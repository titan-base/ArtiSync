"use client";

import { startTransition, useLayoutEffect, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import NextLink from "next/link";
import { DocumentLink as Link } from "./document-link";
import type { DocumentEntry, DocumentFolder, DocumentListing, DocumentPlacement, DocumentPosition, DocumentProject, DocumentSummary } from "@/server/domain/documents/documents";
import { entryPath, folderPath, getFolderSubtreeIds, getFolderTrail } from "../navigation/document-navigation";
import { closeTabs, emptyTabs, moveTab, removeDocument, selectInPane, setReading, togglePin, type Pane, type PaneTabs } from "../navigation/document-pane-state";
import { createDocumentRequest, documentsApiPath } from "../api/documents-api";
import { useDocumentAccessRefresh } from "../hooks/use-document-access-refresh";
import { loadedDocument, needsDocumentBody, useDocumentContents } from "../hooks/use-document-contents";
import { findMarkdownAnchor, markdownFrontMatter } from "../markdown/markdown-embedded-content";
import { matchWikiDocuments, wikiEmbedTitles } from "../markdown/markdown-extensions";
import { hasStoredDocumentDraft, useDocumentDrafts } from "../hooks/use-document-drafts";
import { useDocumentPanes } from "../hooks/use-document-panes";
import { mergeDocumentList, useDocumentListSync } from "../hooks/use-document-list-sync";
import { DocumentPane, DocumentSyncError } from "./document-pane";
import { DocumentHistory } from "./document-history";
import { DocumentRecovery } from "./document-recovery";
import { DocumentPlacementForm, type PlacementTarget } from "./document-placement-form";
import { DocumentBacklinks } from "./document-backlinks";
import { DocumentSidePanel, type SideView } from "./document-side-panel";
import { DocumentOutgoingLinks, DocumentProjectMetadata } from "./document-metadata-panel";
import { DocumentPdfPanel } from "./document-pdf-panel";
import { MarkdownProperties } from "./markdown-properties";
import { DocumentTabs } from "./document-tabs";
import { MarkdownNavigation } from "./markdown-navigation";
import { DocumentTrash } from "./document-trash";
import { DocumentWorkspace } from "./document-workspace";
import { NameForm } from "./name-form";
import { WorkspaceHeader } from "./workspace-header";

const formLabels = {
  folder: "新規フォルダ名",
  document: "新規文書のタイトル",
  rename: "フォルダ名を変更",
};

// ownerId はログイン中のユーザー。下書きはユーザーごとにこのブラウザーへ保存する。
export function DocumentsScreen({ ownerId, workspace, project, projects, readOnly, initialFolders, initialEntries, projectTabs }: {
  ownerId: string;
  workspace: { slug: string; name: string };
  project: DocumentProject;
  // 文書とフォルダの移動先に選べる、同じワークスペースのプロジェクト。
  projects: DocumentProject[];
  readOnly: boolean;
  initialFolders: DocumentFolder[];
  initialEntries: DocumentSummary[];
  // プロジェクトの画面を切り替えるタブ。ヘッダーに出す。
  projectTabs?: ReactNode;
}) {
  const params = useSearchParams();
  useDocumentAccessRefresh();
  const workspaceHref = `/w/${workspace.slug}`;
  const documentsPath = (projectId: string) => `${workspaceHref}/p/${projectId}/documents`;
  const requestDocuments = useMemo(() => createDocumentRequest(documentsApiPath(workspace.slug, project.id)), [workspace.slug, project.id]);
  const [folders, setFolders] = useState(initialFolders);
  const [entries, setEntries] = useState<DocumentListing[]>(initialEntries);
  const applyList = useCallback((nextFolders?: DocumentFolder[], nextEntries?: DocumentSummary[], loaded?: DocumentEntry) => {
    if (nextFolders) setFolders(nextFolders);
    setEntries((previous) => (nextEntries ? mergeDocumentList(previous, nextEntries) : previous).map((item) =>
      loaded?.id === item.id && loaded.revision >= item.revision
        ? { ...loaded, bodyRevision: loaded.revision, folderId: item.folderId, position: item.position } : item));
  }, []);
  const refreshList = useDocumentListSync(requestDocuments, applyList);
  const [placementTarget, setPlacementTarget] = useState<PlacementTarget>();
  const moving = useRef(false);
  const [bodySearching, setBodySearching] = useState(false);
  const [openForm, setOpenForm] = useState<{ kind: keyof typeof formLabels; location: string; pane: Pane; target?: DocumentFolder }>();
  const [deletingId, setDeletingId] = useState<string>();
  // 別のプロジェクトへ移している途中の文書。
  const [movingIds, setMovingIds] = useState<ReadonlySet<string>>(new Set());
  const lockedIds = useMemo(() => new Set(deletingId ? [...movingIds, deletingId] : movingIds), [deletingId, movingIds]);
  const [actionError, setActionError] = useState("");
  const [renameRequest, setRenameRequest] = useState<{ pane: Pane; id: string; version: number }>();
  const [activePane, setActivePane] = useState<Pane>("left");
  const [sideOpen, setSideOpen] = useState<boolean>();
  const [sideView, setSideView] = useState<SideView>("outline");
  const [sideDocumentId, setSideDocumentId] = useState<string>();
  const [outlineJump, setOutlineJump] = useState<{ pane: Pane; id: string; position: number }>();
  const historyPanelId = useId();
  const [wikiAnchor, setWikiAnchor] = useState<{ pane: Pane; id: string; name: string }>();
  const [remoteReplacement, setRemoteReplacement] = useState<Record<string, number>>({});

  const folderParam = params.get("folder");
  const documentParam = params.get("document");
  const entry = entries.find((item) => item.id === documentParam);
  const [panes, setPanes] = useDocumentPanes(entry?.id);
  const folderId = entry ? entry.folderId : folderParam === "root" ? null : folderParam;
  const folder = folders.find((item) => item.id === folderId);
  const isMissing = documentParam !== null ? !entry : folderId !== null && !folder;
  const trail = getFolderTrail(folders, folderId);
  const visibleEntries = useMemo(() => [...entries].sort((a, b) => a.position - b.position), [entries]);
  const visibleById = useMemo(() => new Map(visibleEntries.map((item) => [item.id, item])), [visibleEntries]);
  const latest = useRef({ panes, visibleById });
  useLayoutEffect(() => {
    latest.current = { panes, visibleById };
  }, [panes, visibleById]);
  const rightEntry = panes.right.activeId ? visibleById.get(panes.right.activeId) : undefined;
  if (!rightEntry && activePane === "right") setActivePane("left");
  const sidePane = rightEntry && (entry?.id === rightEntry.id ? activePane === "right" : !entry || sideDocumentId === rightEntry.id)
    ? "right" : "left";
  const sideEntry = sidePane === "right" ? rightEntry : entry;
  const formKey = `${folderParam}/${documentParam}/${rightEntry?.id ?? ""}`;
  const form = openForm?.location === formKey ? openForm.kind : undefined;

  function setForm(kind?: keyof typeof formLabels, target?: DocumentFolder, pane: Pane = "left") {
    setOpenForm(kind ? { kind, location: formKey, target, pane } : undefined);
  }

  function updateTabs(pane: Pane, update: (tabs: PaneTabs) => PaneTabs) {
    setPanes((previous) => ({ ...previous, [pane]: update(previous[pane]) }));
  }

  function selectRight(id: string) {
    setPanes((previous) => selectInPane(previous, "right", id));
    setActivePane("right");
  }

  function visibleTabs(pane: Pane) {
    return panes[pane].ids.flatMap((id) => visibleById.get(id) ?? []);
  }

  function renderTabs(pane: Pane, current: DocumentListing) {
    const tabs = panes[pane];
    const documents = visibleTabs(pane);
    const ids = documents.map((item) => item.id);
    function close(id?: string) {
      const next = closeTabs(tabs, id, ids);
      updateTabs(pane, () => next);
      if (pane === "left" && current.id !== next.activeId) {
        window.history.pushState(null, "", next.activeId ? entryPath(next.activeId) : folderPath(folderId));
      }
    }
    return <DocumentTabs entries={documents} activeId={current.id} pinned={tabs.pinned}
      onSelect={pane === "right" ? selectRight : undefined}
      onClose={close} onCloseAll={() => close()}
      onMove={(id, direction) => updateTabs(pane, (state) => moveTab(state, id, direction, ids))}
      onPin={(id) => updateTabs(pane, (state) => togglePin(state, id))}
      onCreate={readOnly ? undefined : () => setForm("document", undefined, pane)} />;
  }

  function updateEntry(updated: DocumentEntry) {
    setEntries((previous) => previous.map((item) => item.id === updated.id && updated.revision >= item.revision
      ? { ...updated, bodyRevision: updated.revision, folderId: item.folderId, position: item.position } : item));
  }

  // 別のプロジェクトへ移すときに、この画面からなくなるフォルダと文書。
  function movedDocuments(kind: PlacementTarget["kind"], id: string) {
    const movedFolders = kind === "folders" ? getFolderSubtreeIds(folders, id) : new Set<string>();
    return {
      folders: movedFolders,
      documents: kind === "entries" ? [id] : entries.filter((item) => item.folderId && movedFolders.has(item.folderId)).map((item) => item.id),
    };
  }

  function removeMoved(moved: ReturnType<typeof movedDocuments>) {
    const current = new URLSearchParams(window.location.search);
    const currentFolder = current.get("folder");
    if (moved.documents.includes(current.get("document") ?? "") || (currentFolder && moved.folders.has(currentFolder))) {
      window.history.replaceState(null, "", folderPath(null));
    }
    startTransition(() => {
      setPanes((previous) => moved.documents.reduce((panes, id) => removeDocument(panes, id), previous));
      setFolders((previous) => previous.filter((item) => !moved.folders.has(item.id)));
      setEntries((previous) => previous.filter((item) => !moved.documents.includes(item.id)));
    });
  }

  async function place(kind: PlacementTarget["kind"], id: string, placement: DocumentPlacement) {
    if (moving.current) throw new Error("別の移動が処理中です。");
    const movedIds = movedDocuments(kind, id);
    const leavesProject = Boolean(placement.projectId && placement.projectId !== project.id);
    if (leavesProject && movedIds.documents.some((item) => drafts[item] || savingIds.has(item))) {
      throw new Error("保存していない変更があります。自動保存が終わってから移動してください。");
    }
    // 下書きは元のプロジェクトのパスを覚えているので、残したまま移すとログアウト前の確認から開けなくなる。
    if (leavesProject && hasStoredDocumentDraft(ownerId, movedIds.documents)) {
      throw new Error("復旧待ちか、別のタブで編集中の下書きがあります。画面を開き直して下書きを復旧または破棄してから移動してください。");
    }
    moving.current = true;
    if (leavesProject) setMovingIds(new Set(movedIds.documents));
    setActionError("");
    try {
      const { data, status } = await requestDocuments(`/placement/${kind}/${id}`, { method: "PATCH", body: JSON.stringify(placement) });
      if (status === 409) throw new Error(data.error);
      if (leavesProject) {
        removeMoved(movedIds);
        return;
      }
      const positions = new Map<string, DocumentPosition>((data as DocumentPosition[]).map((item) => [item.id, item]));
      if (kind === "folders") {
        setFolders((previous) => previous.map((item) => {
          const change = positions.get(item.id);
          return change ? { ...item, parentId: change.parentId, position: change.position } : item;
        }).sort((a, b) => a.position - b.position));
      } else {
        setEntries((previous) => previous.map((item) => {
          const change = positions.get(item.id);
          return change ? { ...item, folderId: change.parentId, position: change.position } : item;
        }).sort((a, b) => a.position - b.position));
      }
    } finally {
      moving.current = false;
      if (leavesProject) setMovingIds(new Set());
    }
  }

  const documentKey = entries.map((item) => item.id).sort().join(",");
  const { drafts, savingIds, errors, conflicts, recoveryError, recoveryOptions, moves, recover, removeRecovery, change, resume, acceptRemote, save, purgeDrafts, sessionExpired } = useDocumentDrafts(requestDocuments, ownerId, documentsPath(project.id), documentKey, lockedIds, updateEntry, entries, {
    readOnly,
    locate: (projectId) => ({ request: createDocumentRequest(documentsApiPath(workspace.slug, projectId)), path: documentsPath(projectId) }),
  });
  const movedAway = Object.entries(moves).filter(([, move]) => move.project.id !== project.id);
  // 一覧から消えた文書に残っている下書き。移動先が分かっているものは movedAway で知らせる。
  const missingDrafts = Object.entries(recoveryOptions).filter(([id, records]) => records.length > 0 &&
    !entries.some((item) => item.id === id) && !movedAway.some(([movedId]) => movedId === id));
  const openDocuments = [entry, rightEntry].filter((item) => item !== undefined);
  const projectPanel = sideView === "tags" || sideView === "properties";
  const needsWorkspaceBodies = bodySearching || (sideOpen !== false && (sideView === "backlinks" || projectPanel) && Boolean(sideEntry));
  const embedTitles = new Set(openDocuments.flatMap((item) => {
    const body = drafts[item.id]?.body ?? item.body;
    return body?.includes("![[") ? [...wikiEmbedTitles(body)] : [];
  }));
  const pdfBody = sideView === "pdf" && sideEntry && !needsDocumentBody(sideEntry) ? sideEntry.body : undefined;
  const pdfEmbedTitles = pdfBody?.includes("![[") ? wikiEmbedTitles(pdfBody) : new Set<string>();
  const pdfEmbedEntries = [...new Set([...pdfEmbedTitles].flatMap((title) => matchWikiDocuments(visibleEntries, title)))];
  const pdfEmbedDocuments = pdfEmbedEntries.flatMap((item) =>
    item.body === undefined || needsDocumentBody(item) ? [] : [{ id: item.id, title: item.title, body: item.body }]);
  const pdfEmbedRevisionKey = pdfEmbedEntries.map(({ id, revision, bodyRevision }) => `${id}:${bodyRevision ?? revision}`).sort().join(",");
  const pdfEmbedsLoading = pdfEmbedDocuments.length !== pdfEmbedEntries.length;
  const searchableEntries = useMemo(() => visibleEntries.map((item) =>
    needsDocumentBody(item) ? { ...item, body: undefined } : item), [visibleEntries]);
  const embedDocuments = useMemo(() => searchableEntries.map((item) => {
    const draft = drafts[item.id];
    return { ...item, title: draft?.title ?? item.title, body: draft?.body ?? item.body };
  }), [searchableEntries, drafts]);
  const openIds = isMissing ? [] : [...new Set([
    ...openDocuments.map((item) => item.id),
    ...[...embedTitles].flatMap((title) => matchWikiDocuments(embedDocuments, title)).map((item) => item.id),
    ...pdfEmbedEntries.map((item) => item.id),
  ])];
  const openKey = openIds.join(",");
  const draftKey = Object.keys(drafts).sort().join(",");
  const missingWorkspace = needsWorkspaceBodies && visibleEntries.some(needsDocumentBody);
  function applyBodies(loaded: DocumentEntry[]) {
    const byId = new Map(loaded.map((item) => [item.id, item]));
    function replacementFor(item: DocumentListing) {
      const latest = byId.get(item.id);
      return latest && needsDocumentBody(item) && latest.revision >= item.revision ? latest : undefined;
    }

    const replacedIds = entries.flatMap((item) => {
      const latest = replacementFor(item);
      return item.body !== undefined && latest && latest.body !== item.body ? [item.id] : [];
    });
    if (replacedIds.length) markRemoteReplacement(...replacedIds);
    setEntries((previous) => previous.map((item) => {
      const latest = replacementFor(item);
      return latest
        ? { ...latest, bodyRevision: latest.revision, folderId: item.folderId, position: item.position } : item;
    }));
  }

  const openLoad = useDocumentContents(requestDocuments, openKey, entries, applyBodies);
  const workspaceLoad = useDocumentContents(
    requestDocuments,
    !isMissing && needsWorkspaceBodies
      ? visibleEntries.filter((item) => !openIds.includes(item.id)).map((item) => item.id).join(",") : "",
    entries, applyBodies,
  );
  const searchError = openLoad.error ?? workspaceLoad.error;
  const savedSideEntry = sideEntry && loadedDocument(sideEntry);
  const sideBody = sideEntry ? drafts[sideEntry.id]?.body ?? sideEntry.body : undefined;
  const sideTitle = sideEntry ? drafts[sideEntry.id]?.title ?? savedSideEntry?.title ?? sideEntry.title : "";

  useEffect(() => {
    if (needsWorkspaceBodies && !isMissing) return;
    const keep = new Set([...openKey.split(","), ...draftKey.split(",")]);
    let canceled = false;
    queueMicrotask(() => {
      if (canceled) return;
      setEntries((previous) => {
        if (!previous.some((item) => item.body !== undefined && !keep.has(item.id))) return previous;
        return previous.map((item) => item.body === undefined || keep.has(item.id) ? item : {
          id: item.id, title: item.title, folderId: item.folderId, revision: item.revision, position: item.position,
        });
      });
    });
    return () => { canceled = true; };
  }, [openKey, draftKey, needsWorkspaceBodies, isMissing]);

  async function refreshDocument(id: string) {
    const latest = await refreshList(id);
    if (!latest) throw new Error("文書が見つかりません。");
    markRemoteReplacement(id);
  }

  function openWiki(target: string, source: DocumentEntry, pane: Pane) {
    const [name, ...fragment] = target.split("#");
    if (!name.trim() && fragment.length) {
      const anchor = findMarkdownAnchor(drafts[source.id]?.body ?? source.body, fragment.join("#").trim());
      if (!anchor) return false;
      setOutlineJump({ pane, id: source.id, position: anchor.from });
      return true;
    }
    const matching = matchWikiDocuments(embedDocuments, name);
    if (matching.length !== 1) return false;
    const match = matching[0];
    const anchor = fragment.join("#").trim();
    setWikiAnchor(anchor ? { pane, id: match.id, name: anchor } : undefined);
    if (pane === "right") selectRight(match.id);
    else if (match.id !== entry?.id) window.history.pushState(null, "", entryPath(match.id));
    return true;
  }

  function renderPane(target: DocumentListing, pane: Pane, onClose?: () => void) {
    const loadedTarget = loadedDocument(target);
    if (!loadedTarget) return <div className="min-w-0 p-5">
      <p role="status">{openLoad.error ?? "文書を読み込み中…"}</p>
      {openLoad.error && <button type="button" className="mt-2 underline" onClick={openLoad.retry}>再試行</button>}
    </div>;
    return <DocumentPane key={target.id} entry={loadedTarget} draft={drafts[target.id]} conflict={conflicts[target.id]} error={errors[target.id]}
      reading={panes[pane].readingIds.includes(target.id)}
      onReadingChange={(reading) => updateTabs(pane, (tabs) => setReading(tabs, target.id, reading))}
      syncError={needsDocumentBody(target) && openLoad.error && <DocumentSyncError error={openLoad.error} retry={openLoad.retry} />}
      readOnly={readOnly} saving={savingIds.has(target.id)} deleting={deletingId === target.id} moving={movingIds.has(target.id)}
      recovery={!drafts[target.id] && recoveryOptions[target.id]?.length ? (
        <DocumentRecovery saved={loadedTarget} records={recoveryOptions[target.id]}
          onRecover={readOnly ? undefined : (record, revision) => recover(target.id, record, revision)} onDiscard={(record) => removeRecovery(target.id, record)} />
      ) : undefined}
      renameRequest={renameRequest?.pane === pane && renameRequest.id === target.id ? renameRequest.version : undefined}
      embedDocuments={embedDocuments}
      headingJump={outlineJump?.pane === pane && outlineJump.id === target.id ? outlineJump : undefined}
      onRename={() => renameDocument(target, pane)}
      anchor={wikiAnchor?.pane === pane && wikiAnchor.id === target.id ? wikiAnchor : undefined}
      onRenameConsumed={(version) => setRenameRequest((previous) =>
        previous?.pane === pane && previous.id === target.id && previous.version === version ? undefined : previous)}
      onHeadingJumpConsumed={(jump) => setOutlineJump((previous) => previous === jump ? undefined : previous)}
      onAnchorConsumed={(anchor) => setWikiAnchor((previous) => previous === anchor ? undefined : previous)}
      replacement={remoteReplacement[target.id]}
      onOpenWiki={(link) => openWiki(link, loadedTarget, pane)}
      onChange={(value) => change(loadedTarget, value)} onResume={resume} onAcceptRemote={(remote) => {
        markRemoteReplacement(remote.id);
        acceptRemote(remote);
      }} onSave={() => save(target.id)}
      onDelete={() => deleteDocument(target)} onClose={onClose} />;
  }

  function markRemoteReplacement(...ids: string[]) {
    setRemoteReplacement((previous) => {
      const next = { ...previous };
      for (const id of ids) next[id] = (next[id] ?? 0) + 1;
      return next;
    });
  }

  function openRight(target: DocumentSummary) {
    if (!entry) {
      window.history.pushState(null, "", entryPath(target.id));
      return;
    }
    selectRight(target.id);
  }

  function renameFolder(target: DocumentFolder) {
    setForm("rename", target);
  }

  function renameDocument(target: DocumentSummary, pane: Pane = activePane) {
    setRenameRequest((previous) => ({ pane, id: target.id, version: (previous?.version ?? 0) + 1 }));
    if (pane === "right") selectRight(target.id);
    else if (documentParam !== target.id) window.history.pushState(null, "", entryPath(target.id));
  }

  async function deleteFolder(target: DocumentFolder) {
    if (deletingId || !window.confirm(`フォルダ「${target.name}」を削除しますか？`)) return;
    setDeletingId(target.id);
    setActionError("");
    try {
      const { status, data } = await requestDocuments(`/folders/${target.id}`, { method: "DELETE" });
      if (status === 409) {
        setActionError(data.error);
        return;
      }
      if (new URLSearchParams(window.location.search).get("folder") === target.id) {
        window.history.replaceState(null, "", folderPath(target.parentId));
      }
      startTransition(() => {
        setFolders((previous) => previous.filter((item) => item.id !== target.id));
      });
    } catch (failure) {
      setActionError(failure instanceof Error ? failure.message : "フォルダを削除できませんでした。");
    } finally {
      setDeletingId(undefined);
    }
  }

  async function deleteDocument(target: DocumentSummary) {
    if (deletingId || movingIds.has(target.id) || savingIds.has(target.id)) return;
    if (!window.confirm(`「${target.title}」を削除済み文書へ移しますか？\n他のタブを含め、このブラウザーに保存された下書きも削除します。文書を復元しても下書きは戻りません。`)) return;
    setDeletingId(target.id);
    setActionError("");
    try {
      await requestDocuments(`/${target.id}`, { method: "DELETE" });
      const { panes, visibleById } = latest.current;
      const visibleLeft = panes.left.ids.filter((id) => visibleById.has(id));
      const visibleRight = panes.right.ids.filter((id) => visibleById.has(id));
      if (new URLSearchParams(window.location.search).get("document") === target.id) {
        const next = closeTabs(panes.left, target.id, visibleLeft);
        window.history.replaceState(null, "", next.activeId ? entryPath(next.activeId) : folderPath(target.folderId));
      }
      startTransition(() => {
        setPanes((previous) => removeDocument(previous, target.id, { left: visibleLeft, right: visibleRight }));
        setEntries((previous) => previous.filter((item) => item.id !== target.id));
      });
      setRenameRequest((previous) => previous?.id === target.id ? undefined : previous);
      setOutlineJump((previous) => previous?.id === target.id ? undefined : previous);
      setSideDocumentId((previous) => previous === target.id ? undefined : previous);
      if (!purgeDrafts(target.id)) {
        setActionError("文書を削除しましたが、このブラウザーに保存された下書きを消去できなかった可能性があります。");
      }
      setWikiAnchor((previous) => previous?.id === target.id ? undefined : previous);
    } catch (failure) {
      setActionError(failure instanceof Error ? failure.message : "文書を削除できませんでした。");
    } finally {
      setDeletingId(undefined);
    }
  }

  async function submitName(name: string) {
    if (form === "document") {
      const destination = openForm?.pane === "right" ? rightEntry?.folderId ?? null : folderId;
      const { data } = await requestDocuments("", { method: "POST", body: JSON.stringify({ folderId: destination, title: name }) });
      const created: DocumentEntry = data;
      setEntries((previous) => [...previous.filter((item) => item.id !== created.id), created]);
      if (openForm?.pane === "right") selectRight(created.id);
      else window.history.pushState(null, "", entryPath(created.id));
      return;
    }
    if (form === "rename" && openForm?.target) {
      const id = openForm.target.id;
      const { data } = await requestDocuments(`/folders/${id}`, { method: "PATCH", body: JSON.stringify({ name }) });
      setFolders((previous) => previous.map((item) => item.id === id ? data : item));
      return;
    }
    if (form === "folder") {
      const { data } = await requestDocuments("/folders", { method: "POST", body: JSON.stringify({ parentId: folderId, name }) });
      setFolders((previous) => [...previous.filter((item) => item.id !== data.id), data]);
    }
  }

  if (sessionExpired) return <main className="p-6"><a href="/login" className="underline">ログイン画面へ</a></main>;

  return (
    <main className={`bg-slate-50 text-slate-900 ${isMissing ? "min-h-screen" : "flex h-dvh flex-col overflow-hidden"}`}>
      <WorkspaceHeader workspace={{ name: workspace.name, href: workspaceHref }} projectName={project.name} trail={trail} title={entry?.title}>{projectTabs}</WorkspaceHeader>
      {recoveryError && <p role="alert" className="px-4 py-1 text-xs text-amber-900">端末の下書き保存に失敗しました。タブを閉じたり再読み込みしたりする前に、自動保存の状態を確認してください。</p>}
      {actionError && <p role="alert" className="mx-auto max-w-5xl px-5 pt-4 text-sm text-rose-700">{actionError}</p>}
      {movedAway.map(([id, move]) => {
        const blocked = Boolean(move.record || errors[id] || conflicts[id]);
        return <p key={id} role="status" className="px-4 py-2 text-sm text-amber-900">
          「{move.title}」は「{move.project.name}」へ移動されました。
          {drafts[id] && !blocked ? "編集内容を移動先に保存しています…" : <>
            {blocked ? "編集内容はまだ保存できていません。移動先で下書きを復旧できます。" : "編集内容は移動先に保存しました。"}
            <NextLink href={documentsPath(move.project.id) + entryPath(id)} className="ml-2 underline">移動先で開く</NextLink>
          </>}
        </p>;
      })}
      {missingDrafts.length > 0 && <div className="max-h-[50dvh] shrink-0 overflow-y-auto border-b border-amber-200">
        {missingDrafts.map(([id, records]) => <div key={id}>
          <p role="status" className="px-4 pt-3 text-sm text-amber-900">
            「{records[0].draft.title.trim() || "無題"}」は削除または移動されたため、編集内容を保存できませんでした。必要な内容は、破棄する前にコピーしてください。文書が復元されれば、その文書の画面で下書きを復旧できます。
          </p>
          <DocumentRecovery records={records} onDiscard={(record) => removeRecovery(id, record)} />
        </div>)}
      </div>}
      {placementTarget && <div className="mx-auto max-w-lg px-4 pt-4">
        <DocumentPlacementForm key={placementTarget.item.id} target={placementTarget} folders={folders} entries={entries} project={project} projects={projects}
          onSubmit={(placement) => place(placementTarget.kind, placementTarget.item.id, placement)}
          onClose={() => setPlacementTarget(undefined)} />
      </div>}
      {form && !isMissing && (
        <div className="mx-auto max-w-lg px-4 pt-4">
          <NameForm key={`${formKey}/${openForm?.pane}/${form}/${openForm?.target?.id ?? ""}`} label={formLabels[form]} initialName={openForm?.target?.name}
            onSubmit={submitName} onClose={() => setForm(undefined)} />
        </div>
      )}
      {isMissing ? (
        <div className="mx-auto max-w-lg p-6">
          <h1 className="text-xl font-semibold">フォルダまたは文書を開けませんでした</h1>
          <Link href={folderPath(null)} className="mt-4 inline-block text-violet-700 underline">プロジェクトの一番上へ戻る</Link>
        </div>
      ) : (
        <DocumentWorkspace projectName={project.name} readOnly={readOnly}
          onBodySearch={(active) => {
            if (active && !bodySearching) void refreshList().catch(() => undefined);
            setBodySearching(active);
          }}
          searchStatus={missingWorkspace && bodySearching ? searchError ?? "本文を読み込み中…" : undefined}
          onRetrySearch={searchError ? () => { openLoad.retry(); workspaceLoad.retry(); } : undefined}
          folders={folders}
          entries={searchableEntries}
          folderId={folderId} documentId={entry?.id}
          activePane={activePane} onActivate={setActivePane}
          onSelectDocument={activePane === "right" && rightEntry ? (item) => selectRight(item.id) : undefined}
          rightDocumentId={rightEntry?.id} rightPane={rightEntry && renderPane(rightEntry, "right", () => {
            setSideDocumentId(undefined);
            updateTabs("right", () => emptyTabs);
          })}
          tabs={entry && renderTabs("left", entry)}
          rightTabs={rightEntry && renderTabs("right", rightEntry)}
          sideControls={sideEntry && <>
            <button type="button" className="ml-auto hidden rounded px-2 py-1 hover:bg-slate-200 lg:block"
              aria-expanded={sideOpen !== false} aria-controls={historyPanelId}
              onClick={() => setSideOpen(sideOpen === false)}>右パネル ▥</button>
            <button type="button" className="ml-auto rounded px-2 py-1 hover:bg-slate-200 lg:hidden"
              aria-expanded={sideOpen === true} aria-controls={historyPanelId}
              onClick={() => setSideOpen(sideOpen !== true)}>右パネル</button>
          </>}
          sidePanel={sideOpen !== false && sideEntry && (
            <DocumentSidePanel id={historyPanelId} title={projectPanel ? project.name : sideTitle}
              desktopOnly={sideOpen === undefined} onClose={() => setSideOpen(false)}
              view={sideView} onViewChange={setSideView}
              documentOptions={!projectPanel && entry && rightEntry && entry.id !== rightEntry.id ? [entry, rightEntry] : undefined}
              documentId={sideEntry.id} onDocumentChange={setSideDocumentId}>
              {sideView === "outline" && sideEntry.body !== undefined && <MarkdownNavigation body={drafts[sideEntry.id]?.body ?? sideEntry.body} mode="outline"
                onJump={(position) => setOutlineJump({ pane: sidePane, id: sideEntry.id, position })} />}
              {sideView === "backlinks" && !missingWorkspace && <DocumentBacklinks current={sideEntry}
                onSelectDocument={sidePane === "right" ? (item) => selectRight(item.id) : undefined}
                entries={embedDocuments} />}
              {sideView === "outgoing" && sideBody !== undefined && <DocumentOutgoingLinks key={sideEntry.id}
                id={sideEntry.id} body={sideBody} entries={embedDocuments}
                onOpen={(target) => openWiki(target, { ...sideEntry, body: sideBody }, sidePane)}
                onChange={readOnly || lockedIds.has(sideEntry.id) ? undefined : (body) => {
                  if (savedSideEntry) change(savedSideEntry, { title: sideTitle, body });
                }} />}
              {(sideView === "tags" || sideView === "properties") && <DocumentProjectMetadata key={sideView} mode={sideView}
                onSelectDocument={activePane === "right" && rightEntry ? (item) => selectRight(item.id) : undefined}
                entries={embedDocuments} />}
              {sideView === "fileProperties" && sideBody !== undefined && <MarkdownProperties key={sideEntry.id}
                source={markdownFrontMatter(sideBody)?.[1] ?? ""} onChange={readOnly || lockedIds.has(sideEntry.id) ? undefined : (source) => {
                  if (!savedSideEntry) return;
                  const metadata = markdownFrontMatter(sideBody);
                  const block = source ? `---\n${source}\n---` : "---\n---";
                  const body = metadata ? block + sideBody.slice(metadata[0].length) : `${block}\n\n${sideBody}`;
                  change(savedSideEntry, { title: sideTitle, body });
                }} />}
              {sideView === "pdf" && <>
                {drafts[sideEntry.id] && <p role="status" className="mb-2 text-sm text-slate-600">保存済みの内容を PDF に出力します。</p>}
                {pdfBody === undefined || pdfEmbedsLoading ? <p role="status">
                  {openLoad.error ?? (pdfBody === undefined ? "文書を読み込み中…" : "埋め込み文書を読み込み中…")}
                  {openLoad.error && <button type="button" className="ml-2 underline" onClick={openLoad.retry}>再試行</button>}
                </p> : <DocumentPdfPanel key={sideEntry.id} id={sideEntry.id} title={sideEntry.title} body={pdfBody}
                  embedDocuments={pdfEmbedDocuments} embedRevisionKey={pdfEmbedRevisionKey} />}
              </>}
              {sideView === "history" && savedSideEntry && <DocumentHistory key={sideEntry.id}
                request={requestDocuments} readOnly={readOnly}
                entry={savedSideEntry} draft={drafts[sideEntry.id]}
                onRefreshDocument={() => refreshDocument(sideEntry.id)}
                onRestore={(restored) => {
                  markRemoteReplacement(restored.id);
                  acceptRemote(restored);
                }} />}
              {sideView !== "pdf" && needsDocumentBody(sideEntry) && openLoad.error
                ? <DocumentSyncError error={openLoad.error} retry={openLoad.retry} />
                : ((sideView !== "pdf" && sideEntry.body === undefined) || (sideView === "backlinks" || projectPanel) && missingWorkspace) && <p role="status">{searchError ?? "文書を読み込み中…"}
                {searchError && <button type="button" className="ml-2 underline" onClick={() => { openLoad.retry(); workspaceLoad.retry(); }}>再試行</button>}
              </p>}
            </DocumentSidePanel>
          )}
          onOpenRight={openRight}
          onCreate={setForm} onRename={renameFolder} onDelete={deleteFolder}
          onRenameDocument={renameDocument} onDeleteDocument={deleteDocument} onPlace={setPlacementTarget}
          onDropPlacement={(kind, id, placement) => {
            void place(kind, id, placement).catch((failure: unknown) => {
              setActionError(failure instanceof Error ? failure.message : "移動できませんでした。");
            });
          }}>
          {entry ? (
            renderPane(entry, "left")
          ) : (
            <div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h1 className="break-all text-2xl font-semibold">{folder?.name ?? project.name}</h1>
              </div>
              <div className="mt-8 rounded-xl border border-dashed border-slate-200 p-6 text-center">
                <p className="text-slate-700">{readOnly ? "ツリーから文書を選んでください。" : "ツリーから文書を選ぶか、ここに新規文書を作成できます。"}</p>
                {!readOnly && <button onClick={() => setForm("document")} className="mt-4 rounded-lg bg-violet-700 px-4 py-2 font-semibold text-white">＋ 新規文書</button>}
              </div>
              {!folder && <DocumentTrash request={requestDocuments} readOnly={readOnly} onRestore={(restored) => {
                setEntries((previous) => [...previous.filter((item) => item.id !== restored.id), restored].sort((a, b) => a.position - b.position));
              }} />}
            </div>
          )}
        </DocumentWorkspace>
      )}
    </main>
  );
}
