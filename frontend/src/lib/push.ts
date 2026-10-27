import { getPushKey, subscribePush } from "@/lib/api";

/** Web Push needs a service worker, PushManager and Notification (iOS: installed PWA on 16.4+ only). */
export function pushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    typeof Notification !== "undefined"
  );
}

function keyBytes(base64Url: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (base64Url.length % 4)) % 4);
  const raw = atob((base64Url + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/**
 * Subscribes this device (when notifications are allowed) and tells the server; safe to call on
 * every load, as the server replaces a known endpoint. Resolves false when anything is missing.
 */
export async function syncPushSubscription(locale: string): Promise<boolean> {
  if (!pushSupported() || Notification.permission !== "granted") return false;
  try {
    const reg = (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.ready);
    const { publicKey } = await getPushKey();
    let sub = await reg.pushManager.getSubscription();
    if (sub) {
      // A subscription made under another VAPID key (e.g. a reset server key) must be replaced.
      const current = sub.options.applicationServerKey;
      const same = current && btoa(String.fromCharCode(...new Uint8Array(current))) === btoa(String.fromCharCode(...keyBytes(publicKey)));
      if (!same) {
        await sub.unsubscribe();
        sub = null;
      }
    }
    sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
    const json = sub.toJSON();
    if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) return false;
    await subscribePush({ endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth }, locale });
    return true;
  } catch {
    return false;
  }
}
