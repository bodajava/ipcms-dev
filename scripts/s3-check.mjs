#!/usr/bin/env node
/**
 * Proves photo storage works against a real S3 bucket, through the API.
 *
 * The unit tests cover the storage service in isolation and a signer running
 * on test credentials. This one is different on purpose: it drives the actual
 * HTTP endpoints a technician's phone calls, against a backend configured with
 * STORAGE_DRIVER=s3 and real credentials, and then checks the bucket's own
 * answers rather than the app's claims about them.
 *
 * The load-bearing assertion is the last one. A signed URL returning the photo
 * only shows the signature works; it says nothing about whether anyone else
 * could have fetched it. Stripping the signature and getting 403 is the only
 * result that demonstrates the bucket is actually private.
 *
 *   API_URL=http://localhost:4001 node scripts/s3-check.mjs
 */
const API = process.env.API_URL ?? 'http://localhost:4001';
const PASSWORD = process.env.SEED_PASSWORD ?? 'ChangeMe123!';

let step = 0;
const ok = (msg) => console.log(`  ${String(++step).padStart(2)}. ${msg}`);
const fail = (msg) => {
  console.error(`\n  ✗ ${msg}`);
  process.exit(1);
};

async function call(method, path, { body, token, raw, contentType } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/json';
  if (contentType) headers['Content-Type'] = contentType;

  const res = await fetch(`${API}${path}`, {
    method,
    headers,
    body: raw ?? (body ? JSON.stringify(body) : undefined),
  });
  const text = await res.text();
  if (!res.ok) fail(`${method} ${path} → ${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : {};
}

const signIn = (email) =>
  call('POST', '/auth/login', { body: { email, password: PASSWORD } });

// A 1x1 PNG. Small enough to be quick, real enough to pass the content-type
// check the upload endpoint applies.
const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010806000000' +
    '1f15c4890000000a49444154789c6360000002000100ffff0300000600' +
    '057d5b7d0d0000000049454e44ae426082',
  'hex',
);

async function main() {
  console.log(`\nS3 storage check against ${API}\n`);

  const tech = await signIn('technician@psases.dev');
  const supervisor = await signIn('supervisor@psases.dev');
  ok('technician and supervisor sign in');

  const boundary = `----psases${Date.now()}`;
  const multipart = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; ` +
        `filename="site.png"\r\nContent-Type: image/png\r\n\r\n`,
    ),
    PNG,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);

  const uploaded = await call('POST', '/uploads/work-order-photo', {
    token: tech.accessToken,
    raw: multipart,
    contentType: `multipart/form-data; boundary=${boundary}`,
  });
  if (!uploaded.key) fail('upload returned no key');
  if (uploaded.key.startsWith('http')) {
    fail(`upload returned a URL where a key belongs: ${uploaded.key}`);
  }
  ok(`photo uploaded, stored as ${uploaded.key}`);

  // Attach it to a real work order, which is the only way the key reaches the
  // database and comes back out through a read path.
  const visits = await call('GET', '/visits?pageSize=100', {
    token: supervisor.accessToken,
  });
  const visit = visits.items.find(
    (v) => v.status === 'SCHEDULED' && v.technician?.id === tech.user.id,
  );
  if (!visit) fail('no scheduled visit assigned to the seeded technician');

  const wo = await call('POST', `/work-orders/start/${visit.id}`, {
    token: tech.accessToken,
  });
  ok(`work order ${wo.reference} started`);

  await call('POST', `/work-orders/${wo.id}/complete`, {
    token: tech.accessToken,
    body: {
      materials: [],
      observations: [],
      treatmentNotes: 'S3 storage check',
      photoUrls: [uploaded.key],
    },
  });
  ok('work order completed with that photo');

  const detail = await call('GET', `/work-orders/${wo.id}`, {
    token: supervisor.accessToken,
  });
  const url = detail.photoUrls?.[0];
  if (!url) fail('the work order came back with no photo');
  if (url === uploaded.key) fail('the raw key was returned instead of a URL');
  if (!url.includes('amazonaws.com')) fail(`not an S3 URL: ${url}`);
  if (!url.includes('X-Amz-Signature=')) fail('the URL carries no signature');
  ok('reading it back returns a signed S3 URL');

  const fetched = await fetch(url);
  if (!fetched.ok) fail(`the signed URL did not open: HTTP ${fetched.status}`);
  const bytes = Buffer.from(await fetched.arrayBuffer());
  if (!bytes.equals(PNG)) fail('the bytes that came back differ from the ones sent');
  ok(`the signed URL returns the photo, byte-identical (${bytes.length} bytes)`);

  // The one that matters.
  const unsigned = await fetch(url.split('?')[0]);
  if (unsigned.ok) {
    fail(
      `the same URL opened WITHOUT its signature (HTTP ${unsigned.status}). ` +
        'The bucket is public — photographs of customer premises are readable ' +
        'by anyone holding a link.',
    );
  }
  ok(`without the signature the bucket refuses it (HTTP ${unsigned.status})`);

  console.log(`\n  ${step} checks, all green.`);
  console.log(`  Test object left in the bucket: ${uploaded.key}\n`);
}

main().catch((err) => fail(err.message));
