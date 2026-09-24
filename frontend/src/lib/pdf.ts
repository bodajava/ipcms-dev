// Client-side helpers shared by every PDF button. The PDF itself is always
// drawn by the API (one renderer, correct Arabic shaping and RTL); the
// browser only gathers the rows and saves the file.

/** Saves a Blob as a download without navigating away. */
export function downloadBlob(blob: Blob, filename: string, extension = "pdf") {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename.endsWith(`.${extension}`) ? filename : `${filename}.${extension}`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

/**
 * A file name every browser keeps. Chromium discards a download name made of
 * Arabic letters (the file arrives as "download"), so names are ASCII: the
 * caller passes a reference or a route slug, and anything else is dropped.
 */
export function safeFilename(name: string) {
  return (
    name
      .normalize("NFKD")
      .replace(/[^A-Za-z0-9._ -]+/g, "")
      .trim()
      .replace(/\s+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^[-.]+|[-.]+$/g, "")
      .slice(0, 80) || "document"
  );
}

/**
 * The visible text of a rendered table cell, the way a reader sees it:
 * whitespace collapsed, and anything marked `data-pdf-skip` (icons, action
 * buttons inside a cell) left out.
 */
export function cellText(el: Element): string {
  const clone = el.cloneNode(true) as Element;
  clone.querySelectorAll("[data-pdf-skip], svg, button[aria-hidden='true']").forEach((n) => n.remove());
  return (clone.textContent ?? "").replace(/\s+/g, " ").trim();
}
