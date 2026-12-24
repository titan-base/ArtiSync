"use client";

import type { ComponentProps } from "react";
import { useIdeaAccessRefresh } from "../hooks/use-idea-access-refresh";
import { Workspace } from "./workspace";

export function IdeasScreen(props: ComponentProps<typeof Workspace>) {
  useIdeaAccessRefresh();
  return <Workspace {...props} />;
}
