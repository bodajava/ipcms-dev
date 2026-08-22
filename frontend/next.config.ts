import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const nextConfig: NextConfig = {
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

  /**
   * The API is served from this same origin, through here.
   *
   * The browser used to call the backend's own domain directly, which makes
   * the session cookie a third-party cookie — and browsers no longer keep
   * those. Safari discards them by default, so every reload, and every switch
   * between /en and /ar, silently ended the session: the refresh cookie was
   * never sent, the token could not be renewed, and the app concluded nobody
   * was signed in. SameSite=None does not save it; that permits cross-site
   * cookies, it does not stop a browser blocking them outright.
   *
   * Proxying makes the cookie first-party, which is the one arrangement no
   * browser is deprecating. It also means the app needs no CORS at all.
   *
   * BACKEND_ORIGIN is read on the server only — it is never shipped to the
   * browser, which is why the API's address is no longer a NEXT_PUBLIC_ value.
   */
  async rewrites() {
    const backend = process.env.BACKEND_ORIGIN ?? "http://localhost:4000";

    // Falling back to localhost is right in development and useless in a
    // deployment, where the host refuses to proxy to a private address and
    // answers 404 with DNS_HOSTNAME_RESOLVED_PRIVATE — a message that names
    // neither this rewrite nor the variable behind it, on a page that looks
    // merely broken. Fail the build instead, and say which variable is
    // missing.
    if (
      process.env.NODE_ENV === "production" &&
      !process.env.BACKEND_ORIGIN &&
      !process.env.NEXT_PHASE?.includes("lint")
    ) {
      throw new Error(
        "BACKEND_ORIGIN is not set. The app serves the API from its own " +
          "origin by proxying to it, and without this it would proxy to " +
          "localhost. Set it to the API's URL, e.g. https://api.example.com",
      );
    }

    return [
      { source: "/api/backend/:path*", destination: `${backend}/:path*` },
    ];
  },
};

export default withNextIntl(nextConfig);
