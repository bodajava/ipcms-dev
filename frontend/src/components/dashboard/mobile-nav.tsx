"use client";

import { Menu } from "lucide-react";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { SidebarNav } from "@/components/dashboard/sidebar-nav";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

export function MobileNav() {
  const t = useTranslations("nav");
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button className="md:hidden" variant="outline" size="icon" aria-label={t("openMenu")}>
          <Menu className="size-5" />
        </Button>
      </DialogTrigger>
      <DialogContent
        className="top-0 start-0 h-dvh max-h-dvh w-[min(20rem,85vw)] max-w-none translate-x-0 translate-y-0 overflow-y-auto rounded-none p-0 pb-[env(safe-area-inset-bottom)] duration-0 rtl:translate-x-0"
      >
        <DialogHeader className="sr-only">
          <DialogTitle>{t("menu")}</DialogTitle>
        </DialogHeader>
        <SidebarNav onNavigate={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}
