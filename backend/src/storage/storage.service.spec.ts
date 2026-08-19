import { BadRequestException } from '@nestjs/common';
import { readFile, rm } from 'fs/promises';
import { join } from 'path';
import { tmpdir } from 'os';
import { StorageService, MAX_UPLOAD_BYTES } from './storage.service';

const file = (over: Partial<{ mimetype: string; size: number }> = {}) => ({
  buffer: Buffer.from('binary'),
  mimetype: 'image/jpeg',
  size: 1024,
  originalname: 'photo.jpg',
  ...over,
});

describe('StorageService (local driver)', () => {
  const dir = join(tmpdir(), `psases-storage-test-${Date.now()}`);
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
