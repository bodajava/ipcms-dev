/** Above this, a GPS fix is too rough to pin a device without a warning. */
export const ACCURACY_WARNING_M = 25;

export interface Fix {
  latitude: number;
  longitude: number;
  accuracy: number;
}

/**
 * One high-accuracy GPS fix. Only works in a secure context (HTTPS or
 * localhost); on plain http the browser refuses without asking.
 */
export function currentPosition(timeoutMs = 20_000): Promise<Fix> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      reject(new Error("unsupported"));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy),
        }),
      (err) => reject(err),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 0 },
    );
  });
}
