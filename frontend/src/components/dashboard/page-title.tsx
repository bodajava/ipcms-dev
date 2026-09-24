"use client";

import { createContext, useContext } from "react";

// The page's own title, so a list export can head its PDF with it without
// every page passing it down. Static (a prop of the shell), so it keeps the
// shell prerenderable.
const PageTitleContext = createContext<{ title: string; subtitle?: string } | null>(null);

export function PageTitleProvider({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return <PageTitleContext.Provider value={{ title, subtitle }}>{children}</PageTitleContext.Provider>;
}

export function usePageTitle() {
  return useContext(PageTitleContext);
}
