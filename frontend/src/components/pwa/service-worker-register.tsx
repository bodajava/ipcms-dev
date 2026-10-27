"use client";

import { useEffect } from "react";

/**
 * Registers the service worker (public/sw.js) so the app installs and a page
 * visited before still opens without signal. Production only: in development a
 * worker would serve stale files and hide every edit.
 */
export function ServiceWorkerRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    const register = () => void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
    if (document.readyState === "complete") register();
    else window.addEventListener("load", register, { once: true });
    return () => window.removeEventListener("load", register);
  }, []);
  return null;
}
