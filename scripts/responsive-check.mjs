#!/usr/bin/env node
/**
 * Checks the app holds together at phone, tablet and desktop widths.
 *
 * "Responsive" is easy to assert and easy to get wrong, because a page can
 * look fine in a screenshot while a table pushes the body 200px wider than the
 * screen — the reader only finds out when they swipe and the whole layout
 * slides. So this measures rather than looks:
 *
 *   - the document must not scroll sideways at any width
 *   - no single element may stick out past the viewport
 *   - tap targets on phones must reach 44px, the size a thumb actually hits
 *
 * The technician's view matters most here. That one is used one-handed, on a
 * phone, in someone's kitchen — not at a desk.
 *
 *   node scripts/responsive-check.mjs
 */
import { createRequire } from 'node:module';

// Playwright is a frontend dependency, and this script sits at the repo root,
// so a bare import resolves from the wrong node_modules and fails.
const { chromium } = createRequire(
  new URL('../frontend/package.json', import.meta.url),
)('@playwright/test');

const BASE = process.env.APP_URL ?? 'http://localhost:3001';
const PASSWORD = process.env.SEED_PASSWORD ?? 'ChangeMe123!';

const WIDTHS = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'laptop', width: 1280, height: 800 },
];

// Both locales, because Arabic is RTL and a layout can hold in one direction
// and break in the other.
const PAGES = [
  '/en',
  '/en/customers',
  '/en/work-orders',
  '/en/inventory',
  '/en/invoices',
  '/en/reports',
  '/en/reports/view?report=sales',
  '/en/my-day',
  '/ar',
  '/ar/customers',
  '/ar/work-orders',
  '/ar/reports/view?report=aging',
  '/ar/my-day',
];

const problems = [];

async function measure(page, path, viewport) {
  await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle' });

  const result = await page.evaluate((vw) => {
    const doc = document.documentElement;
    const overflow = doc.scrollWidth - vw;

    // Which elements actually cross the edge. Fixed/sticky items and anything
    // deliberately hidden are excluded — they are not what a reader swipes.
    const offenders = [];
    for (const el of document.body.querySelectorAll('*')) {
      const style = getComputedStyle(el);
      if (style.position === 'fixed' || style.visibility === 'hidden') continue;
      if (style.overflowX === 'auto' || style.overflowX === 'scroll') continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const past = Math.round(Math.max(r.right - vw, -r.left));
      if (past > 1) {
        offenders.push({
          tag: el.tagName.toLowerCase(),
          cls: (el.className?.toString?.() ?? '').slice(0, 60),
          past,
        });
      }
    }

    // Tap targets. 44px is the figure that comes from thumbs, not from a grid.
    const small = [];
    for (const el of document.querySelectorAll(
      'button, a[href], [role="button"], input[type="checkbox"]',
    )) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.height < 44) {
        small.push({
          label: (el.textContent ?? '').trim().slice(0, 30) || el.tagName,
          height: Math.round(r.height),
        });
      }
    }

    return { overflow, offenders: offenders.slice(0, 4), small: small.slice(0, 4), smallCount: small.length };
  }, viewport.width);

  const label = `${viewport.name.padEnd(7)} ${path}`;
  if (result.overflow > 1) {
    problems.push({ path, viewport: viewport.name, kind: 'overflow', result });
    console.log(`  ✗ ${label}  scrolls ${result.overflow}px sideways`);
    for (const o of result.offenders) {
      console.log(`        ${o.tag}.${o.cls} sticks out ${o.past}px`);
    }
  } else if (viewport.name === 'phone' && result.smallCount > 0) {
    problems.push({ path, viewport: viewport.name, kind: 'tap-target', result });
    console.log(`  ! ${label}  ${result.smallCount} tap target(s) under 44px`);
    for (const s of result.small) console.log(`        "${s.label}" is ${s.height}px`);
  } else {
    console.log(`  ✓ ${label}`);
  }
}

async function main() {
  const browser = await chromium.launch();
  const context = await browser.newContext();
  const page = await context.newPage();

  // Sign in once; the session carries across the viewport changes.
  await page.goto(`${BASE}/en/login`, { waitUntil: 'networkidle' });
  await page.fill('input[type="email"]', process.env.SEED_EMAIL ?? 'ops@psases.dev');
  await page.fill('input[type="password"]', PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.pathname.includes('login'), { timeout: 20000 });
  console.log('\nsigned in\n');

  for (const viewport of WIDTHS) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    for (const path of PAGES) await measure(page, path, viewport);
    console.log('');
  }

  await browser.close();

  const hard = problems.filter((p) => p.kind === 'overflow');
  console.log(
    hard.length
      ? `\n  ${hard.length} layout(s) scroll sideways — that is a real break.\n`
      : `\n  Nothing scrolls sideways at any width.\n`,
  );
  process.exit(hard.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
