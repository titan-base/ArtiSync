import { useMemo } from "react";
import type { DocumentListing, DocumentSummary } from "@/server/domain/documents/documents";
import { entryPath } from "../navigation/document-navigation";
import { wikiLinkTargets } from "../markdown/obsidian-markdown";
import { DocumentLink } from "./document-link";

export function DocumentBacklinks({ current, entries }: { current: DocumentSummary; entries: DocumentListing[] }) {
  const links = useMemo(() => {
    const title = current.title.trim().normalize().toLowerCase();
    if (entries.filter((entry) => entry.title.trim().normalize().toLowerCase() === title).length !== 1) return [];
    return entries.filter((entry) => entry.id !== current.id && entry.body !== undefined && wikiLinkTargets(entry.body).has(title));
  }, [current.id, current.title, entries]);
  return links.length ? (
    <ul className="space-y-1 text-sm">
      {links.map((entry) => <li key={entry.id}>
        <DocumentLink href={entryPath(entry.id)} className="block break-words rounded px-2 py-1.5 text-violet-800 hover:bg-violet-100">
          {entry.title}
        </DocumentLink>
      </li>)}
    </ul>
  ) : <p className="px-2 text-sm text-slate-600">この文書を参照している文書はありません。</p>;
}
