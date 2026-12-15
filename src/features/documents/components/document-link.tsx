"use client";

import Link from "next/link";
import type { ComponentProps } from "react";

export function DocumentLink({ href, onSelectDocument, ...props }: Omit<ComponentProps<typeof Link>, "href" | "onNavigate"> & { href: string; onSelectDocument?: () => void }) {
  return (
    <Link {...props} href={href} prefetch={false} onNavigate={(event) => {
      event.preventDefault();
      if (onSelectDocument) return onSelectDocument();
      window.history.pushState(null, "", href);
    }} />
  );
}
