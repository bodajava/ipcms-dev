#!/usr/bin/env node
/**
 * Builds the frontend as static files for a PHP-only host.
 *
 *   node scripts/build-static.mjs [outDir]
 *
 * `next build` refuses a static export while a proxy (middleware) exists, and
 * next-intl's locale proxy is only needed by the Node deployment: with a static
 * export every page already lives under /en/ and /ar/, and the PHP host sends
 * "/" to one of them. So the proxy file is set aside for the duration of the
 * build and always put back.
 */
import { spawnSync } from "node:child_process";
import { existsSync, renameSync, rmSync, cpSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const proxy = join(root, "src", "proxy.ts");
const aside = join(root, "src", "proxy.ts.static-export-off");
const built = join(root, ".next-export");
const outDir = resolve(process.argv[2] ?? join(root, "..", "php", "public"));

let moved = false;
try {
  if (existsSync(proxy)) {
    renameSync(proxy, aside);
    moved = true;
  }
  rmSync(built, { recursive: true, force: true });
  const result = spawnSync(process.execPath, [join(root, "node_modules", "next", "dist", "bin", "next"), "build"], {
    cwd: root,
    stdio: "inherit",
    // NEXT_PUBLIC_CLIENT_PDF: the PHP API has no PDF engine, so the browser draws every PDF itself
    // (src/lib/pdf-render) from the data the API returns for `?format=json`.
    env: { ...process.env, STATIC_EXPORT: "1", NEXT_PUBLIC_REALTIME_DISABLED: "1", NEXT_PUBLIC_CLIENT_PDF: "1", NODE_ENV: "production" },
  });
  if (result.status !== 0) process.exitCode = result.status ?? 1;
  else {
    mkdirSync(outDir, { recursive: true });
    // Drop the previous export (content-hashed chunks would pile up); index.php, .htaccess and uploads stay.
    for (const entry of readdirSync(built)) rmSync(join(outDir, entry), { recursive: true, force: true });
    cpSync(built, outDir, { recursive: true });
    console.log(`\nStatic frontend copied to ${outDir}`);
  }
} finally {
  if (moved) renameSync(aside, proxy);
}
