import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { randomUUID } from 'crypto';
import { mkdir, writeFile, unlink } from 'fs/promises';
import { join } from 'path';

export interface StoredFile {
  key: string;
  url: string;
}

/**
 * How long a viewing link stays valid.
 *
 * These are photographs of customers' premises — kitchens, storerooms, an
 * infestation in a named business. Long enough to open a work order and read
 * it without the images dying mid-session; short enough that a link copied out
 * of a browser, forwarded, or left in a log stops working the same hour.
 */
const SIGNED_URL_TTL_SECONDS = 15 * 60;

// Work-order evidence is photos taken on a phone. Anything outside this list
// is rejected rather than stored — an upload endpoint that accepts arbitrary
// content types is a file-drop for whoever finds it.
const ALLOWED_MIME = new Map<string, string>([
  ['image/jpeg', '.jpg'],
  ['image/png', '.png'],
  ['image/webp', '.webp'],
  ['image/heic', '.heic'],
]);

/**
 * Largest photo the API will accept.
 *
 * Configurable because the ceiling is not always ours. A serverless platform
 * imposes its own request-body limit — Vercel's is 4.5MB — and it is enforced
 * *before* the request reaches this code, so a larger value here does not
 * raise it: the upload is rejected by the platform with an error this app
 * never sees and cannot phrase. Phone photos routinely exceed 4.5MB, so on
 * such a host set MAX_UPLOAD_MB to 4 and the refusal at least comes from us,
 * naming the real limit, instead of failing opaquely on a technician standing
 * in a customer's kitchen.
 *
 * The durable fix is uploading straight to the bucket with a presigned PUT,
 * which never passes the file through the API at all. Not built yet.
 */
export const MAX_UPLOAD_BYTES =
  Number(process.env.MAX_UPLOAD_MB || 10) * 1024 * 1024;

/**
 * Two drivers behind one interface.
 *
 * `local` writes under STORAGE_LOCAL_DIR and serves from /uploads — it is what
 * runs on a single box and in development, and it works with no third-party
 * account. `s3` is the multi-instance answer: local disk does not survive a
 * container restart and is not shared between replicas, so any real deployment
 * on more than one instance must set STORAGE_DRIVER=s3.
 *
 * The driver is chosen from env at boot and logged, so it is never a surprise
 * which one is live.
 */
@Injectable()
export class StorageService implements OnModuleInit {
  private readonly logger = new Logger(StorageService.name);
  private readonly driver =
    process.env.STORAGE_DRIVER === 's3' ? 's3' : 'local';
  private readonly localDir =
    process.env.STORAGE_LOCAL_DIR ?? join(process.cwd(), 'uploads');
  private readonly publicBase = process.env.STORAGE_PUBLIC_URL ?? '';
  private s3?: S3Client;
  private bucket?: string;

  async onModuleInit() {
    if (this.driver === 's3') {
      this.bucket = process.env.S3_BUCKET;
      if (!this.bucket) {
        throw new Error('STORAGE_DRIVER=s3 requires S3_BUCKET to be set');
      }
      // S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY are preferred over the
      // AWS_-prefixed names, and exist because of where this runs. On a
      // serverless host the platform is itself on Lambda, and the Lambda
      // runtime sets AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY to the
      // function's own execution role. Configuring the bucket's keys under
      // those names means either the platform refuses them or the runtime
      // wins — and the failure reads as "access denied to your own bucket",
      // which sends you looking at the bucket policy instead of the names.
      //
      // With neither pair set, the SDK's default chain still applies, so an
      // EC2 instance role or a local ~/.aws/credentials keeps working.
      const accessKeyId =
        process.env.S3_ACCESS_KEY_ID ?? process.env.AWS_ACCESS_KEY_ID;
      const secretAccessKey =
        process.env.S3_SECRET_ACCESS_KEY ?? process.env.AWS_SECRET_ACCESS_KEY;

      this.s3 = new S3Client({
        region: process.env.S3_REGION ?? 'us-east-1',
        // endpoint lets this point at MinIO / R2 / Spaces, not only AWS.
        ...(process.env.S3_ENDPOINT
          ? { endpoint: process.env.S3_ENDPOINT, forcePathStyle: true }
          : {}),
        ...(accessKeyId && secretAccessKey
          ? { credentials: { accessKeyId, secretAccessKey } }
          : {}),
      });

      const source = process.env.S3_ACCESS_KEY_ID
        ? 'S3_ACCESS_KEY_ID'
        : process.env.AWS_ACCESS_KEY_ID
          ? 'AWS_ACCESS_KEY_ID'
          : 'the default credential chain';
      this.logger.log(
        `Storage driver: s3 (bucket ${this.bucket}, credentials from ${source})`,
      );
    } else {
      await mkdir(this.localDir, { recursive: true });
      this.logger.log(`Storage driver: local (${this.localDir})`);
      if (process.env.NODE_ENV === 'production') {
        this.logger.warn(
          'Local disk storage in production: uploads are lost on redeploy and are not shared ' +
            'between instances. Set STORAGE_DRIVER=s3 for any multi-instance deployment.',
        );
      }
    }
  }

  assertAcceptable(file: { mimetype: string; size: number }) {
    if (!ALLOWED_MIME.has(file.mimetype)) {
      throw new BadRequestException(
        `Unsupported file type ${file.mimetype}. Allowed: ${[...ALLOWED_MIME.keys()].join(', ')}`,
      );
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      throw new BadRequestException(
        `File is larger than ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)}MB`,
      );
    }
  }

  async save(
    file: {
      buffer: Buffer;
      mimetype: string;
      size: number;
      originalname: string;
    },
    prefix = 'work-orders',
  ): Promise<StoredFile> {
    this.assertAcceptable(file);

    // The stored name never derives from originalname: a client-supplied name
    // is how path traversal and content-type confusion get in.
    const ext = ALLOWED_MIME.get(file.mimetype)!;
    const key = `${prefix}/${new Date().getFullYear()}/${randomUUID()}${ext}`;

    if (this.driver === 's3') {
      await this.s3!.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: file.buffer,
          ContentType: file.mimetype,
        }),
      );
    } else {
      const target = join(this.localDir, key);
      await mkdir(join(target, '..'), { recursive: true });
      await writeFile(target, file.buffer);
    }

    // The key is what callers persist. The URL is for showing the photo back
    // immediately after upload, and on S3 it expires — see resolveUrl.
    return { key, url: await this.resolveUrl(key) };
  }

  /**
   * Turns a stored key into a URL that can be put in an <img> right now.
   *
   * The bucket is private, so an S3 object has no URL that works on its own:
   * this signs a short-lived one per request. Nothing durable should ever hold
   * the result — persist the key and call this on the way out.
   *
   * Rows written before the switch hold a full URL rather than a key. Those
   * pass through untouched, so old work orders keep rendering instead of
   * turning into broken images.
   */
  async resolveUrl(keyOrUrl: string): Promise<string> {
    if (/^https?:\/\//i.test(keyOrUrl)) return keyOrUrl;

    if (this.driver === 's3') {
      return getSignedUrl(
        this.s3!,
        new GetObjectCommand({ Bucket: this.bucket, Key: keyOrUrl }),
        { expiresIn: SIGNED_URL_TTL_SECONDS },
      );
    }

    return `${this.publicBase.replace(/\/$/, '')}/uploads/${keyOrUrl}`;
  }

  /** resolveUrl over a list, signed in parallel. */
  resolveUrls(keysOrUrls: string[]): Promise<string[]> {
    return Promise.all(keysOrUrls.map((k) => this.resolveUrl(k)));
  }

  async remove(key: string): Promise<void> {
    try {
      if (this.driver === 's3') {
        await this.s3!.send(
          new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
        );
      } else {
        await unlink(join(this.localDir, key));
      }
    } catch (err) {
      // A missing file is already the desired end state; anything else is
      // logged rather than failing the caller's request.
      this.logger.warn(`Could not remove ${key}: ${(err as Error).message}`);
    }
  }
}
