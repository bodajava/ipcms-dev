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
} from '@aws-sdk/client-s3';
import { randomUUID } from 'crypto';
import { mkdir, writeFile, unlink } from 'fs/promises';
import { join } from 'path';

export interface StoredFile {
  key: string;
  url: string;
}

// Work-order evidence is photos taken on a phone. Anything outside this list
// is rejected rather than stored — an upload endpoint that accepts arbitrary
// content types is a file-drop for whoever finds it.
const ALLOWED_MIME = new Map<string, string>([
  ['image/jpeg', '.jpg'],
  ['image/png', '.png'],
  ['image/webp', '.webp'],
  ['image/heic', '.heic'],
]);

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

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
      this.s3 = new S3Client({
        region: process.env.S3_REGION ?? 'us-east-1',
        // endpoint lets this point at MinIO / R2 / Spaces, not only AWS.
        ...(process.env.S3_ENDPOINT
          ? { endpoint: process.env.S3_ENDPOINT, forcePathStyle: true }
          : {}),
      });
      this.logger.log(`Storage driver: s3 (bucket ${this.bucket})`);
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
      const base =
        this.publicBase ||
        `https://${this.bucket}.s3.${process.env.S3_REGION ?? 'us-east-1'}.amazonaws.com`;
      return { key, url: `${base.replace(/\/$/, '')}/${key}` };
    }

    const target = join(this.localDir, key);
    await mkdir(join(target, '..'), { recursive: true });
    await writeFile(target, file.buffer);
    return { key, url: `${this.publicBase.replace(/\/$/, '')}/uploads/${key}` };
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
