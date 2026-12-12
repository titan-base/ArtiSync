"use client";

import Link from "next/link";
import type { ComponentProps } from "react";

export function DocumentLink({ href, ...props }: Omit<ComponentProps<typeof Link>, "href" | "onNavigate"> & { href: string }) {
  return (
    <Link {...props} href={href} prefetch={false} onNavigate={(event) => {
      event.preventDefault();
      window.history.pushState(null, "", href);
    }} />
  );
}
