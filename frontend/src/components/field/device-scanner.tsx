"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

// The Barcode Detection API is not in TypeScript's DOM library yet.
interface DetectedBarcode {
  rawValue: string;
}
interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<DetectedBarcode[]>;
}
type BarcodeDetectorCtor = new (opts: { formats: string[] }) => BarcodeDetectorLike;

/** Whether this browser can scan QR codes natively (Chrome on Android, not iOS Safari). */
export function canScanQr() {
  return typeof window !== "undefined" && "BarcodeDetector" in window;
}

/**
 * Camera QR scanner for device labels. Uses the native BarcodeDetector, so it
 * adds no dependency; where that is missing the round falls back to typing
 * the code. The camera is released as soon as a code is read or the scanner
 * closes.
 */
export function DeviceScanner({
  onResult,
  onClose,
}: {
  onResult: (raw: string) => void;
  onClose: () => void;
}) {
  const t = useTranslations("field.devices");
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState(false);
  const done = useRef(onResult);
  useEffect(() => {
    done.current = onResult;
  });

  useEffect(() => {
    let stream: MediaStream | null = null;
    let frame = 0;
    let stopped = false;
    const Detector = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
    if (!Detector || !navigator.mediaDevices?.getUserMedia) {
      queueMicrotask(() => setError(true));
      return;
    }
    const detector = new Detector({ formats: ["qr_code"] });
    const tick = async () => {
      if (stopped || !video.current) return;
      try {
        if (video.current.readyState >= 2) {
          const codes = await detector.detect(video.current);
          if (codes[0]?.rawValue) {
            stopped = true;
            done.current(codes[0].rawValue);
            return;
          }
        }
      } catch {
        // A frame that cannot be decoded is normal; try the next one.
      }
      frame = requestAnimationFrame(() => void tick());
    };
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: "environment" }, audio: false })
      .then((s) => {
        if (stopped) {
          s.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = s;
        if (video.current) {
          video.current.srcObject = s;
          void video.current.play().catch(() => undefined);
        }
        frame = requestAnimationFrame(() => void tick());
      })
      .catch(() => setError(true));
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  return (
    <div className="grid gap-2 rounded-lg border p-2">
      {error ? (
        <p className="text-sm text-destructive">{t("scanUnavailable")}</p>
      ) : (
        <video ref={video} className="aspect-square w-full rounded-md bg-black object-cover" muted playsInline />
      )}
      <Button type="button" variant="outline" onClick={onClose}>
        {t("closeScanner")}
      </Button>
    </div>
  );
}
