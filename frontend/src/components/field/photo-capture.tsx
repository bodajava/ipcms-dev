"use client";

import { Camera, Loader2, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { uploadWorkOrderPhoto, type UploadedPhoto } from "@/lib/api";
import { Button } from "@/components/ui/button";

const MAX_PHOTOS = 8;

/**
 * Work-order evidence photos (manual §9 "إضافة الصور").
 *
 * `capture="environment"` makes a phone open the rear camera directly instead
 * of the file browser, which is what a technician standing in front of the
 * problem actually wants; on desktop the same input falls back to a file
 * picker. Each file uploads as it is chosen so a slow connection does not
 * stall the whole submit at the end.
 */
export function PhotoCapture({
  photos,
  onChange,
  upload = uploadWorkOrderPhoto,
}: {
  photos: UploadedPhoto[];
  onChange: (photos: UploadedPhoto[]) => void;
  upload?: (file: File) => Promise<UploadedPhoto>;
}) {
  const t = useTranslations("field.photos");
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(0);
  const [error, setError] = useState<string | null>(null);

  async function handleFiles(files: FileList | null) {
    if (!files?.length) return;
    setError(null);

    const room = MAX_PHOTOS - photos.length;
    const chosen = Array.from(files).slice(0, room);
    if (chosen.length < files.length) setError(t("tooMany", { max: MAX_PHOTOS }));

    setUploading((n) => n + chosen.length);
    const uploaded: UploadedPhoto[] = [];

    for (const file of chosen) {
      try {
        uploaded.push(await upload(file));
      } catch (err) {
        // One bad file must not discard the ones that already succeeded.
        console.error("Photo upload failed", err);
        setError(t("failed"));
      } finally {
        setUploading((n) => n - 1);
      }
    }

    if (uploaded.length) onChange([...photos, ...uploaded]);
    if (inputRef.current) inputRef.current.value = ""; // re-picking the same file must fire change
  }

  return (
    <div className="grid gap-2">
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/heic"
        capture="environment"
        multiple
        className="hidden"
        onChange={(e) => handleFiles(e.target.files)}
      />

      <div className="flex flex-wrap gap-2">
        {photos.map((photo) => (
          <div key={photo.key} className="relative">
            {/* Plain <img>: these are runtime-uploaded URLs, not build-time
                assets, so next/image's optimiser has nothing to add here. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={photo.url}
              alt=""
              className="size-20 rounded-md border object-cover"
            />
            <button
              type="button"
              aria-label={t("remove")}
              onClick={() => onChange(photos.filter((p) => p.key !== photo.key))}
              className="absolute -end-1.5 -top-1.5 rounded-full bg-destructive p-1 text-white shadow"
            >
              <X className="size-3" />
            </button>
          </div>
        ))}

        {uploading > 0 &&
          Array.from({ length: uploading }).map((_, i) => (
            <div
              key={`pending-${i}`}
              className="flex size-20 items-center justify-center rounded-md border border-dashed"
            >
              <Loader2 className="size-5 animate-spin text-muted-foreground" />
            </div>
          ))}
      </div>

      <Button
        type="button"
        variant="outline"
        size="sm"
        className="justify-self-start"
        disabled={photos.length >= MAX_PHOTOS || uploading > 0}
        onClick={() => inputRef.current?.click()}
      >
        <Camera className="size-4" />
        {t("add")}
      </Button>

      <p className="text-xs text-muted-foreground">
        {t("count", { count: photos.length, max: MAX_PHOTOS })}
      </p>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
