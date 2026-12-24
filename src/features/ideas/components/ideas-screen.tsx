"use client";

import { useRouter } from "next/navigation";
import type { ComponentProps } from "react";
import { useIdeaAccessRefresh } from "../hooks/use-idea-access-refresh";
import { Workspace } from "./workspace";

export function IdeasScreen(props: ComponentProps<typeof Workspace>) {
  const router = useRouter();
  useIdeaAccessRefresh();
  return <Workspace {...props} onNavigate={href => router.push(href)} />;
}
