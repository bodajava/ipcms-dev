import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const nextConfig: NextConfig = {
  // The production image copies .next/standalone, which Next only emits when
  // this is set. Its absence is why that image could not be built: the
  // Dockerfile named the requirement in a comment and nothing satisfied it.
  output: "standalone",
  turbopack: {
    root: __dirname,
  },
  // Cache Components: routes prerender a static shell that commits
  // immediately, and only genuinely per-request data streams in behind its
  // Suspense boundary.
  cacheComponents: true,
  experimental: {
    // instant() silently no-ops unless the build exposes the testing API, so
    // the e2e would pass vacuously. Opt in explicitly for measured builds
    // only — never set in a real deployment.
    exposeTestingApiInProductionBuild: process.env.EXPOSE_TESTING_API === "1",
  },
};

export default withNextIntl(nextConfig);
