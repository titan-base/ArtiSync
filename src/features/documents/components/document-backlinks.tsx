import { useMemo } from "react";
import type { DocumentListing, DocumentSummary } from "@/server/domain/documents/documents";
import { entryPath } from "../navigation/document-navigation";
import { matchWikiDocuments, wikiLinkTargets } from "../markdown/markdown-extensions";
import { DocumentLink } from "./document-link";

export function DocumentBacklinks({ current, entries, onSelectDocument }: {
  entries: DocumentListing[];
  current: DocumentSummary;
  onSelectDocument?: (entry: DocumentSummary) => void;
}) {
  const links = useMemo(() => {
    return entries.filter((entry) => entry.id !== current.id && entry.body !== undefined &&
      [...wikiLinkTargets(entry.body)].some((target) => {
        const matches = matchWikiDocuments(entries, target);
        return matches.length === 1 && matches[0].id === current.id;
      }));
  }, [current.id, entries]);
  return links.length ? (
    <ul className="space-y-1 text-sm">
      {links.map((entry) => <li key={entry.id}>
        <DocumentLink href={entryPath(entry.id)} onSelectDocument={onSelectDocument ? () => onSelectDocument(entry) : undefined} className="block break-words rounded px-2 py-1.5 text-violet-800 hover:bg-violet-100">
          {entry.title}
        </DocumentLink>
      </li>)}
    </ul>
  ) : <p className="px-2 text-sm text-slate-600">この文書を参照している文書はありません。</p>;
}
