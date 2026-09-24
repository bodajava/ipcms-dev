import { BadRequestException } from '@nestjs/common';
import { readFile, rm } from 'fs/promises';
import { join } from 'path';
import { tmpdir } from 'os';
import { createHash } from 'crypto';
import {
  StorageService,
  MAX_UPLOAD_BYTES,
  pngDimensions,
} from './storage.service';
import { makePng, pngDataUrl } from '../../test/png-fixture';

const file = (over: Partial<{ mimetype: string; size: number }> = {}) => ({
  buffer: Buffer.from('binary'),
  mimetype: 'image/jpeg',
  size: 1024,
  originalname: 'photo.jpg',
  ...over,
});

describe('StorageService (local driver)', () => {
  const dir = join(tmpdir(), `ipcms-storage-test-${Date.now()}`);
  let service: StorageService;

  beforeAll(async () => {
    process.env.STORAGE_DRIVER = 'local';
    process.env.STORAGE_LOCAL_DIR = dir;
    process.env.STORAGE_PUBLIC_URL = 'http://localhost:4000';
    service = new StorageService();
    await service.onModuleInit();
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('stores a drawn signature PNG and reads the same bytes back', async () => {
    const dataUrl = pngDataUrl(600, 240);
    const saved = await service.saveDataUrl(dataUrl, 'signatures', {
      maxBytes: 256 * 1024,
    });
    expect(saved.key).toMatch(/^signatures\/\d{4}\/[0-9a-f-]{36}\.png$/);
    expect(saved).toMatchObject({ width: 600, height: 240 });
    const bytes = await service.read(saved.key);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(saved.sha256);
  });

  it('refuses a data URL that is not really a PNG', async () => {
    const fake = `data:image/png;base64,${Buffer.from('<svg/>').toString('base64')}`;
    await expect(
      service.saveDataUrl(fake, 'signatures', { maxBytes: 1024 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    // The 8-byte magic alone, as the old smoke script sent, is not a PNG.
    expect(pngDimensions(makePng(10, 10).subarray(0, 8))).toBeNull();
  });

  it('refuses a signature outside the size bounds', async () => {
    await expect(
      service.saveDataUrl(pngDataUrl(10, 5), 'signatures', {
        maxBytes: 256 * 1024,
        minSize: [50, 20],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.saveDataUrl(pngDataUrl(600, 240), 'signatures', { maxBytes: 10 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('never reads outside its own directory', async () => {
    await expect(service.read('../../etc/passwd')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('rejects a content type that is not an image', () => {
    expect(() =>
      service.assertAcceptable(file({ mimetype: 'application/pdf' })),
    ).toThrow(BadRequestException);
  });

  it('rejects a file over the size cap', () => {
    expect(() =>
      service.assertAcceptable(file({ size: MAX_UPLOAD_BYTES + 1 })),
    ).toThrow(BadRequestException);
  });

  it('accepts the image types a phone camera produces', () => {
    for (const mimetype of [
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/heic',
    ]) {
      expect(() => service.assertAcceptable(file({ mimetype }))).not.toThrow();
    }
  });

  it('writes the bytes and returns a URL that matches the key', async () => {
    const saved = await service.save(file());

    expect(saved.key).toMatch(/^work-orders\/\d{4}\/[0-9a-f-]{36}\.jpg$/);
    expect(saved.url).toBe(`http://localhost:4000/uploads/${saved.key}`);
    await expect(readFile(join(dir, saved.key))).resolves.toEqual(
      Buffer.from('binary'),
    );
  });

  it('never derives the stored name from the client-supplied filename', async () => {
    // A traversal attempt in originalname must not reach the key at all.
    const saved = await service.save(file({}));
    const hostile = await service.save({
      ...file(),
      originalname: '../../etc/passwd',
    });

    for (const key of [saved.key, hostile.key]) {
      expect(key).not.toContain('..');
      expect(key).not.toContain('passwd');
    }
  });

  it('gives every upload a distinct key, even for identical files', async () => {
    const a = await service.save(file());
    const b = await service.save(file());
    expect(a.key).not.toBe(b.key);
  });

  it('treats removing a file that is already gone as success', async () => {
    await expect(
      service.remove('work-orders/2026/does-not-exist.jpg'),
    ).resolves.toBeUndefined();
  });
});

describe('StorageService URL resolution (local driver)', () => {
  const dir = join(tmpdir(), `ipcms-storage-resolve-${Date.now()}`);
  let service: StorageService;

  beforeAll(async () => {
    process.env.STORAGE_DRIVER = 'local';
    process.env.STORAGE_LOCAL_DIR = dir;
    process.env.STORAGE_PUBLIC_URL = 'http://localhost:4000';
    service = new StorageService();
    await service.onModuleInit();
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('serves a key from the public base', async () => {
    await expect(service.resolveUrl('work-orders/2026/abc.jpg')).resolves.toBe(
      'http://localhost:4000/uploads/work-orders/2026/abc.jpg',
    );
  });

  it('passes a stored full URL through untouched', async () => {
    // Rows written before photos moved to keys hold a whole URL. Treating one
    // as a key would produce .../uploads/https://... and a broken image.
    const legacy = 'http://localhost:4000/uploads/work-orders/2026/old.jpg';
    await expect(service.resolveUrl(legacy)).resolves.toBe(legacy);
  });
});

describe('StorageService (s3 driver)', () => {
  let service: StorageService;

  beforeAll(async () => {
    process.env.STORAGE_DRIVER = 's3';
    process.env.S3_BUCKET = 'test-bucket';
    process.env.S3_REGION = 'us-east-1';
    delete process.env.S3_ENDPOINT;
    delete process.env.STORAGE_PUBLIC_URL;
    // Signing is arithmetic over the request and the secret — no network and
    // no real account. These let the genuine signer run instead of a stub, so
    // the test exercises the same code path production does.
    process.env.AWS_ACCESS_KEY_ID = 'AKIAIOSFODNN7EXAMPLE';
    process.env.AWS_SECRET_ACCESS_KEY =
      'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';

    service = new StorageService();
    await service.onModuleInit();
  });

  afterAll(() => {
    process.env.STORAGE_DRIVER = 'local';
    delete process.env.S3_BUCKET;
    delete process.env.AWS_ACCESS_KEY_ID;
    delete process.env.AWS_SECRET_ACCESS_KEY;
  });

  it('signs a key rather than returning a bare bucket URL', async () => {
    const url = await service.resolveUrl('work-orders/2026/abc.jpg');

    expect(url).toContain('test-bucket');
    expect(url).toContain('work-orders/2026/abc.jpg');
    // The signature is the point: an unsigned URL against a private bucket is
    // an access-denied page where a photograph should be.
    expect(url).toContain('X-Amz-Signature=');
  });

  it('signs a URL that expires, and within the hour', async () => {
    const url = new URL(await service.resolveUrl('work-orders/2026/abc.jpg'));
    const expires = Number(url.searchParams.get('X-Amz-Expires'));

    expect(expires).toBeGreaterThan(0);
    expect(expires).toBeLessThanOrEqual(3600);
  });

  it('still passes a stored full URL through untouched', async () => {
    const legacy = 'https://cdn.example.com/work-orders/2026/old.jpg';
    await expect(service.resolveUrl(legacy)).resolves.toBe(legacy);
  });

  it('resolves a list in order', async () => {
    const urls = await service.resolveUrls(['a/one.jpg', 'b/two.jpg']);

    expect(urls).toHaveLength(2);
    expect(urls[0]).toContain('a/one.jpg');
    expect(urls[1]).toContain('b/two.jpg');
  });
});

describe('StorageService credential naming', () => {
  // Vercel and other serverless hosts run on Lambda, whose runtime sets
  // AWS_ACCESS_KEY_ID to the function's own execution role. The bucket's keys
  // therefore need names of their own, and those names must win.
  //
  // Which credentials were actually used is readable from the signature:
  // SigV4 puts the access key id in X-Amz-Credential.
  const BUCKET_KEY = 'AKIABUCKETOWNKEY1234';
  const PLATFORM_KEY = 'AKIAPLATFORMROLE5678';
  const SECRET = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';

  const clear = () => {
    for (const k of [
      'S3_ACCESS_KEY_ID',
      'S3_SECRET_ACCESS_KEY',
      'AWS_ACCESS_KEY_ID',
      'AWS_SECRET_ACCESS_KEY',
    ]) {
      delete process.env[k];
    }
  };

  const signedWith = async (): Promise<string> => {
    process.env.STORAGE_DRIVER = 's3';
    process.env.S3_BUCKET = 'test-bucket';
    process.env.S3_REGION = 'us-east-1';
    const service = new StorageService();
    await service.onModuleInit();
    const url = await service.resolveUrl('work-orders/2026/x.jpg');
    return decodeURIComponent(
      new URL(url).searchParams.get('X-Amz-Credential') ?? '',
    );
  };

  beforeEach(clear);
  afterAll(() => {
    clear();
    process.env.STORAGE_DRIVER = 'local';
    delete process.env.S3_BUCKET;
  });

  it('uses S3_ACCESS_KEY_ID when it is set', async () => {
    process.env.S3_ACCESS_KEY_ID = BUCKET_KEY;
    process.env.S3_SECRET_ACCESS_KEY = SECRET;
    expect(await signedWith()).toContain(BUCKET_KEY);
  });

  it('falls back to AWS_ACCESS_KEY_ID, so existing setups keep working', async () => {
    process.env.AWS_ACCESS_KEY_ID = BUCKET_KEY;
    process.env.AWS_SECRET_ACCESS_KEY = SECRET;
    expect(await signedWith()).toContain(BUCKET_KEY);
  });

  it('prefers S3_ over AWS_ when the platform has set its own', async () => {
    // This is the case that matters on Vercel: both are present, and picking
    // the wrong one fails as "access denied to your own bucket", which sends
    // you reading the bucket policy rather than the variable names.
    process.env.S3_ACCESS_KEY_ID = BUCKET_KEY;
    process.env.S3_SECRET_ACCESS_KEY = SECRET;
    process.env.AWS_ACCESS_KEY_ID = PLATFORM_KEY;
    process.env.AWS_SECRET_ACCESS_KEY = SECRET;

    const credential = await signedWith();
    expect(credential).toContain(BUCKET_KEY);
    expect(credential).not.toContain(PLATFORM_KEY);
  });
});
