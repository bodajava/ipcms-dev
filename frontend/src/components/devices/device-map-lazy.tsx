"use client";

import dynamic from "next/dynamic";

/**
 * Leaflet reads `window` as soon as it is imported, so the map is only ever
 * loaded in the browser. `ssr: false` is only allowed from a client module.
 */
export const DeviceMapLazy = dynamic(() => import("./device-map"), {
  ssr: false,
  loading: () => <div className="h-80 animate-pulse rounded-lg border bg-muted" />,
});
