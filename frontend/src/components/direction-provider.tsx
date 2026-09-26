"use client";

import { Direction } from "radix-ui";

/**
 * Tells every Radix primitive which way the page reads.
 *
 * The `dir` on <html> is enough for CSS, but Radix does not read it: Tabs,
 * Select, DropdownMenu and friends take the direction from this context and
 * fall back to "ltr". Tabs even writes that fallback onto its root as a `dir`
 * attribute, which flipped everything inside a tab back to left-to-right on
 * the Arabic UI — reversed tab order, a mirrored toolbar, a matrix reading
 * the wrong way — and it made arrow-key navigation run backwards in menus.
 */
export function DirectionProvider({
  dir,
  children,
}: {
  dir: "ltr" | "rtl";
  children: React.ReactNode;
}) {
  return <Direction.DirectionProvider dir={dir}>{children}</Direction.DirectionProvider>;
}
