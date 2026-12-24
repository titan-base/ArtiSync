import assert from "node:assert/strict";
import { test } from "node:test";
import { Hono } from "hono";
import { registerTypeScriptHooks } from "./helpers/ts-loader.mjs";

const hooks = registerTypeScriptHooks();
const { createWorkspaceAccess } = await import("../src/server/application/workspaces/access.ts");
const { createWorkspaceService } = await import("../src/server/application/workspaces/workspaces.ts");
const { createProjectService } = await import("../src/server/application/projects/projects.ts");
const { createImageService } = await import("../src/server/application/images/images.ts");
const { createInviteService } = await import("../src/server/application/invites/invites.ts");
const { createDocumentService } = await import("../src/server/application/documents/documents.ts");
const { createDocumentRoutes } = await import("../src/server/presentation/routes/documents.ts");
const { detectImageType } = await import("../src/server/domain/images/images.ts");
const { copyText } = await import("../src/lib/clipboard.ts");
const { safeNextPath, withNextPath } = await import("../src/lib/next-path.ts");
hooks.deregister();

const roles = ["owner", "admin", "member", "observer"];
const now = new Date("2026-01-01T00:00:00Z");
const day = 24 * 60 * 60 * 1000;

// ユーザー ID とメンバー ID には同じ値を使う。
function setup(initial, kind = "team") {
  const workspace = { id: "workspace", slug: "slug", name: "Team", kind, iconId: null };
  const members = new Map(Object.entries(initial));
  const deleted = [];
  const links = [];
  const revokeAddressed = async (_workspace, email) => {
    for (const link of links) if (link.email === email) link.revokedAt ??= now;
  };
  const repository = {
    findMembership: async (userId, slug) => slug === workspace.slug && members.has(userId)
      ? { workspace, memberId: userId, userId, role: members.get(userId) } : undefined,
    listMembers: async () => [...members].map(([id, role]) => ({ id, userId: id, name: id, email: `${id}@example.com`, role })),
    exclusively: async (_id, work) => work(),
    changeRole: async (_actor, _workspace, id, role) => { members.set(id, role); },
    removeMember: async (_actor, _workspace, id) => { members.delete(id); },
    leave: async (actor) => { members.delete(actor.userId); },
    addMember: async (_workspace, id, role) => { if (!members.has(id)) members.set(id, role); },
    transferOwnership: async (_workspace, from, to) => {
      if (members.get(from) !== "owner" || !members.has(to)) return false;
      members.set(from, "admin");
      members.set(to, "owner");
      return true;
    },
    renameTeam: async () => {},
    deleteTeam: async (_actor, id) => { deleted.push(id); },
  };
  const access = createWorkspaceAccess(repository);
  const service = createWorkspaceService({
    repository, access, invites: { countRequests: async () => new Map(), revokeAddressed },
    images: { listIds: async () => [] }, storage: { remove: async () => {} },
  });
  return { workspace, members, deleted, links, revokeAddressed, repository, access, service };
}

// 本番と同じように、メンバーの変更を並んだ順に 1 件ずつ行う。
function serialize(repository) {
  let previous = Promise.resolve();
  repository.exclusively = (_id, work) => {
    const current = previous.then(work, work);
    previous = current.catch(() => {});
    return current;
  };
}

const actor = (userId) => ({ userId, headers: new Headers() });
const rejects = (promise, kind) => assert.rejects(promise, (error) => error.kind === kind);

test("non-members cannot tell that a workspace exists", async () => {
  const { access } = setup({ owner: "owner" });
  await rejects(access.view("stranger", "slug"), "not-found");
  await rejects(access.edit("stranger", "slug"), "not-found");
  await rejects(access.manageTeam("stranger", "slug"), "not-found");
  await rejects(access.view("owner", "missing"), "not-found");
});

test("only owners and admins manage a team and observers cannot edit", async () => {
  const { access } = setup(Object.fromEntries(roles.map((role) => [role, role])));
  for (const role of roles) {
    await access.view(role, "slug");
    if (role === "observer") await rejects(access.edit(role, "slug"), "forbidden");
    else await access.edit(role, "slug");
    if (role === "owner" || role === "admin") await access.manageTeam(role, "slug");
    else await rejects(access.manageTeam(role, "slug"), "forbidden");
  }
});

test("a personal workspace rejects team operations", async () => {
  const { service, access } = setup({ owner: "owner" }, "personal");
  await rejects(access.manageTeam("owner", "slug"), "conflict");
  await rejects(service.leave(actor("owner"), "slug"), "conflict");
  await rejects(service.deleteTeam(actor("owner"), "slug", "Team"), "conflict");
});

test("admins manage other admins but never owners", async () => {
  const { service, members } = setup({ owner: "owner", admin: "admin", other: "admin", member: "member" });
  await service.changeRole(actor("admin"), "slug", "other", "member");
  assert.equal(members.get("other"), "member");
  await rejects(service.changeRole(actor("admin"), "slug", "member", "owner"), "forbidden");
  await rejects(service.changeRole(actor("admin"), "slug", "owner", "member"), "forbidden");
  await rejects(service.removeMember(actor("admin"), "slug", "owner"), "forbidden");
  await rejects(service.changeRole(actor("member"), "slug", "member", "admin"), "forbidden");
  await service.removeMember(actor("admin"), "slug", "other");
  assert.equal(members.has("other"), false);
});

test("the last owner cannot be demoted, removed or leave", async () => {
  const { service, members } = setup({ owner: "owner", member: "member" });
  await rejects(service.changeRole(actor("owner"), "slug", "owner", "admin"), "conflict");
  await rejects(service.removeMember(actor("owner"), "slug", "owner"), "conflict");
  await rejects(service.leave(actor("owner"), "slug"), "conflict");
  await service.changeRole(actor("owner"), "slug", "member", "owner");
  await service.leave(actor("owner"), "slug");
  assert.deepEqual([...members], [["member", "owner"]]);
});

test("transferring ownership makes the previous owner an admin", async () => {
  const { service, members } = setup({ owner: "owner", admin: "admin", member: "member" });
  await rejects(service.transferOwnership(actor("admin"), "slug", "member"), "forbidden");
  await rejects(service.transferOwnership(actor("owner"), "slug", "owner"), "invalid");
  await rejects(service.transferOwnership(actor("owner"), "slug", "missing"), "conflict");
  await service.transferOwnership(actor("owner"), "slug", "member");
  assert.equal(members.get("owner"), "admin");
  assert.equal(members.get("member"), "owner");
});

test("deleting a team needs an owner and the exact team name", async () => {
  const { service, deleted } = setup({ owner: "owner", admin: "admin" });
  await rejects(service.deleteTeam(actor("admin"), "slug", "Team"), "forbidden");
  await rejects(service.deleteTeam(actor("owner"), "slug", "team"), "invalid");
  assert.deepEqual(deleted, []);
  await service.deleteTeam(actor("owner"), "slug", "Team");
  assert.deepEqual(deleted, ["workspace"]);
});

test("an icon saved while the team is being deleted leaves no file behind", async () => {
  for (const deleteFirst of [true, false]) {
    const { workspace, members, repository, access } = setup({ owner: "owner" });
    serialize(repository);
    const files = new Set();
    const rows = new Set();
    let saving;
    const saveStarted = new Promise((resolve) => { saving = resolve; });
    const storage = { put: async (id) => { files.add(id); }, remove: async (id) => { files.delete(id); } };
    const imageRepository = {
      // 一覧を取ったあとに保存が割り込める間を空ける。
      listIds: async () => { const ids = [...rows]; await new Promise(setImmediate); return ids; },
      replaceIcon: async (_workspace, image) => { saving(); await new Promise(setImmediate); rows.add(image.id); return null; },
    };
    repository.deleteTeam = async () => { members.clear(); rows.clear(); };
    const service = createWorkspaceService({ repository, access, invites: {}, images: imageRepository, storage });
    const icons = createImageService({ repository: imageRepository, storage, workspaces: repository, access });
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const remove = () => service.deleteTeam(actor("owner"), workspace.slug, workspace.name);
    const save = () => icons.setTeamIcon("owner", workspace.slug, png);
    if (deleteFirst) await Promise.all([remove(), rejects(save(), "not-found")]);
    else {
      const saved = save();
      await saveStarted;
      await Promise.all([saved, remove()]);
    }
    assert.equal(files.size, 0);
  }
});

test("only managers see member email addresses", async () => {
  const { service } = setup({ admin: "admin", member: "member" });
  assert.equal((await service.listMembers("admin", "slug"))[0].email, "admin@example.com");
  assert.ok((await service.listMembers("member", "slug")).every(({ email }) => email === undefined));
});

test("members create projects and only managers delete them by name", async () => {
  const { access } = setup(Object.fromEntries(roles.map((role) => [role, role])));
  const removed = [];
  const projects = createProjectService({
    list: async () => [], find: async () => ({ id: "project", name: "Project" }),
    create: async (_workspace, name) => ({ id: "project", name }),
    remove: async (_workspace, id) => { removed.push(id); return true; },
  }, access);
  await projects.create("member", "slug", "Project");
  await rejects(projects.create("observer", "slug", "Project"), "forbidden");
  await rejects(projects.remove("member", "slug", "project", "Project"), "forbidden");
  await rejects(projects.remove("admin", "slug", "project", "Other"), "invalid");
  await projects.remove("admin", "slug", "project", "Project");
  assert.deepEqual(removed, ["project"]);
});

function setupInvites(initial) {
  const team = setup(initial);
  const { links } = team;
  const requests = new Set();
  let time = now;
  const service = createInviteService({
    workspaces: team.repository, access: team.access, now: () => time,
    cipher: { encrypt: async (token) => `encrypted:${token}`, decrypt: async (value) => value.slice("encrypted:".length) },
    repository: {
      create: async (_workspace, link) => {
        const created = { id: String(links.length), revokedAt: null, createdAt: time, ...link };
        links.push(created);
        return { id: created.id, email: created.email, expiresAt: created.expiresAt };
      },
      list: async () => links,
      findByTokenHash: async (hash) => {
        const link = links.find(({ tokenHash }) => tokenHash === hash);
        return link && { link, workspace: team.workspace };
      },
      findEncryptedToken: async (_workspace, id) => links[id]?.tokenEncrypted,
      revoke: async (_workspace, id) => Boolean(links[id] && (links[id].revokedAt = time)),
      revokeAddressed: team.revokeAddressed,
      findRequest: async (_workspace, id) => requests.has(id) ? { userId: id, email: guest.email } : undefined,
      hasRequest: async (_workspace, id) => requests.has(id),
      createRequest: async (_workspace, id) => { requests.add(id); },
      deleteRequest: async (_workspace, id) => requests.delete(id),
    },
  });
  return { ...team, requests, service, team: team.service, advance: (ms) => { time = new Date(time.getTime() + ms); } };
}

const guest = { id: "guest", email: "Guest@example.com", emailVerified: true };

test("an open invite link joins only after approval with the chosen role", async () => {
  const { service, members, requests, links } = setupInvites({ owner: "owner", admin: "admin", member: "member" });
  await rejects(service.create("member", "slug", { duration: "7d" }), "forbidden");
  const { token } = await service.create("admin", "slug", { duration: "7d" });
  assert.equal(JSON.stringify(links[0].tokenHash).includes(token), false);
  assert.equal(await service.revealToken("admin", "slug", "0"), token);
  assert.equal((await service.preview(token)).status, "signed-out");
  assert.equal((await service.preview(token, guest)).status, "ready");
  assert.deepEqual(await service.accept(token, guest), { status: "pending" });
  assert.equal((await service.preview(token, guest)).status, "pending");
  assert.equal(members.has("guest"), false);
  await rejects(service.approveRequest("admin", "slug", "guest", "owner"), "forbidden");
  await service.approveRequest("admin", "slug", "guest", "observer");
  assert.equal(members.get("guest"), "observer");
  assert.equal(requests.size, 0);
  await rejects(service.approveRequest("admin", "slug", "guest", "member"), "not-found");
});

test("an addressed invite admits only its verified recipient without approval", async () => {
  const { service, members } = setupInvites({ owner: "owner" });
  const { token } = await service.create("owner", "slug", { email: "guest@Example.com", duration: "7d" });
  for (const user of [{ ...guest, email: "other@example.com" }, { ...guest, emailVerified: false }]) {
    assert.equal((await service.preview(token, user)).status, "wrong-account");
    await rejects(service.accept(token, user), "forbidden");
  }
  assert.deepEqual(await service.accept(token, guest), { status: "joined", slug: "slug" });
  assert.equal(members.get("guest"), "member");
});

test("joining with an addressed invite uses up every link to that address", async () => {
  const { service, members } = setupInvites({ owner: "owner" });
  const first = await service.create("owner", "slug", { email: "Guest@example.com", duration: "never" });
  const second = await service.create("owner", "slug", { email: guest.email, duration: "7d" });
  const other = await service.create("owner", "slug", { email: "other@example.com", duration: "7d" });
  const open = await service.create("owner", "slug", { duration: "7d" });
  await service.accept(first.token, guest);
  members.delete("guest");
  for (const { token } of [first, second]) {
    assert.equal((await service.preview(token, guest)).status, "invalid");
    await rejects(service.accept(token, guest), "not-found");
  }
  assert.equal(members.has("guest"), false);
  assert.equal((await service.preview(other.token)).status, "signed-out");
  assert.equal((await service.preview(open.token)).status, "signed-out");
});

test("joining through an open link also uses up links addressed to the new member", async () => {
  const { service, members, requests, links, repository } = setupInvites({ owner: "owner" });
  const addressed = await service.create("owner", "slug", { email: guest.email, duration: "never" });
  const other = await service.create("owner", "slug", { email: "other@example.com", duration: "7d" });
  const open = await service.create("owner", "slug", { duration: "7d" });
  await service.accept(open.token, guest);
  // 参加させられなかったときは、宛先つきのリンクも申請も残す。
  const { addMember } = repository;
  repository.addMember = async () => { throw new Error("failed"); };
  await assert.rejects(service.approveRequest("owner", "slug", "guest", "observer"), /failed/);
  assert.deepEqual([links[0].revokedAt, requests.has("guest")], [null, true]);
  repository.addMember = addMember;
  await service.approveRequest("owner", "slug", "guest", "observer");
  assert.equal(members.get("guest"), "observer");
  members.delete("guest");
  assert.equal((await service.preview(addressed.token, guest)).status, "invalid");
  await rejects(service.accept(addressed.token, guest), "not-found");
  assert.equal((await service.preview(other.token)).status, "signed-out");
  assert.equal((await service.preview(open.token)).status, "signed-out");
});

test("opening an addressed invite twice at once joins once without an error", async () => {
  const { service, members, repository } = setupInvites({ owner: "owner" });
  serialize(repository);
  const { token } = await service.create("owner", "slug", { email: guest.email, duration: "7d" });
  const joined = { status: "joined", slug: "slug" };
  assert.deepEqual(await Promise.all([service.accept(token, guest), service.accept(token, guest)]), [joined, joined]);
  assert.equal(members.get("guest"), "member");
});

test("an addressed invite revoked while waiting does not admit anyone", async () => {
  const { service, members, repository } = setupInvites({ owner: "owner" });
  const { token } = await service.create("owner", "slug", { email: guest.email, duration: "7d" });
  repository.exclusively = async (_id, work) => {
    await service.revoke("owner", "slug", "0");
    return work();
  };
  await rejects(service.accept(token, guest), "not-found");
  assert.equal(members.has("guest"), false);
});

test("removed or departed members cannot return with a link sent to them", async () => {
  for (const leave of [
    (team) => team.removeMember(actor("owner"), "slug", "guest"),
    (team) => team.leave(actor("guest"), "slug"),
  ]) {
    // 参加したあとに作られたリンクも取り消す。
    const { service, team, members } = setupInvites({ owner: "owner", guest: "observer" });
    const old = await service.create("owner", "slug", { email: guest.email, duration: "never" });
    await leave(team);
    await rejects(service.accept(old.token, guest), "not-found");
    assert.equal(members.has("guest"), false);
    const fresh = await service.create("owner", "slug", { email: guest.email, duration: "7d" });
    await service.accept(fresh.token, guest);
    assert.equal(members.get("guest"), "member");
  }
});

test("a refused removal or departure keeps the links", async () => {
  const { service, team } = setupInvites({ owner: "owner", admin: "admin" });
  const { token } = await service.create("owner", "slug", { email: "owner@example.com", duration: "7d" });
  await rejects(team.removeMember(actor("admin"), "slug", "owner"), "forbidden");
  await rejects(team.leave(actor("owner"), "slug"), "conflict");
  assert.equal((await service.preview(token)).status, "signed-out");
});

test("an approval waiting in line fails once the approver loses the right", async () => {
  for (const [change, role, kind] of [
    [(team) => team.changeRole(actor("owner"), "slug", "approver", "admin"), "owner", "forbidden"],
    [(team) => team.changeRole(actor("owner"), "slug", "approver", "member"), "member", "forbidden"],
    [(team) => team.removeMember(actor("owner"), "slug", "approver"), "member", "not-found"],
  ]) {
    const { service, team, members, requests, repository } = setupInvites({ owner: "owner", approver: "owner" });
    serialize(repository);
    requests.add("guest");
    // 先に降格を並ばせ、承認が最初の権限確認を通ってから進める。
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const blocker = repository.exclusively("workspace", () => gate);
    const changed = change(team);
    const approved = rejects(service.approveRequest("approver", "slug", "guest", role), kind);
    await new Promise(setImmediate);
    release();
    await Promise.all([blocker, changed, approved]);
    assert.equal(members.has("guest"), false);
    assert.equal(requests.has("guest"), true);
  }
});

test("a rejection waiting in line fails once the rejecter loses the right", async () => {
  for (const [change, kind] of [
    [(team) => team.changeRole(actor("owner"), "slug", "admin", "member"), "forbidden"],
    [(team) => team.removeMember(actor("owner"), "slug", "admin"), "not-found"],
  ]) {
    const { service, team, requests, repository } = setupInvites({ owner: "owner", admin: "admin" });
    serialize(repository);
    requests.add("guest");
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const blocker = repository.exclusively("workspace", () => gate);
    const changed = change(team);
    const rejected = rejects(service.rejectRequest("admin", "slug", "guest"), kind);
    await new Promise(setImmediate);
    release();
    await Promise.all([blocker, changed, rejected]);
    assert.equal(requests.has("guest"), true);
  }
});

test("an invite waiting in line is not created once its creator loses the right", async () => {
  for (const [change, kind] of [
    [(team) => team.changeRole(actor("owner"), "slug", "admin", "member"), "forbidden"],
    [(team) => team.removeMember(actor("owner"), "slug", "admin"), "not-found"],
    [(team) => team.leave(actor("admin"), "slug"), "not-found"],
  ]) {
    const { service, team, links, repository } = setupInvites({ owner: "owner", admin: "admin" });
    serialize(repository);
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const blocker = repository.exclusively("workspace", () => gate);
    const changed = change(team);
    const created = rejects(service.create("admin", "slug", { email: "admin@example.com", duration: "never" }), kind);
    await new Promise(setImmediate);
    release();
    await Promise.all([blocker, changed, created]);
    assert.equal(links.length, 0);
  }
});

test("opening an invite as a member keeps the current role", async () => {
  const { service, members } = setupInvites({ owner: "owner", guest: "observer" });
  const { token } = await service.create("owner", "slug", { email: guest.email, duration: "never" });
  assert.deepEqual(await service.preview(token, guest), { status: "member", slug: "slug" });
  assert.deepEqual(await service.accept(token, guest), { status: "joined", slug: "slug" });
  assert.equal(members.get("guest"), "observer");
});

test("reopening a used invite still leads its new member to the team", async () => {
  const { service, links } = setupInvites({ owner: "owner" });
  const { token } = await service.create("owner", "slug", { email: guest.email, duration: "7d" });
  await service.accept(token, guest);
  assert.ok(links[0].revokedAt);
  assert.deepEqual(await service.preview(token, guest), { status: "member", slug: "slug" });
  assert.deepEqual(await service.accept(token, guest), { status: "joined", slug: "slug" });
  assert.equal((await service.preview(token)).status, "invalid");
  assert.equal((await service.preview(token, { ...guest, id: "other" })).status, "invalid");
});

test("a join request stays pending after its link expires or is revoked", async () => {
  for (const end of [({ advance }) => advance(7 * day), ({ service }) => service.revoke("owner", "slug", "0")]) {
    const invites = setupInvites({ owner: "owner" });
    const { service } = invites;
    const { token } = await service.create("owner", "slug", { duration: "7d" });
    await service.accept(token, guest);
    await end(invites);
    assert.equal((await service.preview(token, guest)).status, "pending");
    assert.deepEqual(await service.accept(token, guest), { status: "pending" });
    // 却下されたあとは、使えなくなったリンクで申請し直せない。
    await service.rejectRequest("owner", "slug", "guest");
    assert.equal((await service.preview(token, guest)).status, "invalid");
    await rejects(service.accept(token, guest), "not-found");
  }
});

test("expired and revoked invite links stop working", async () => {
  const { service, advance } = setupInvites({ owner: "owner" });
  const week = await service.create("owner", "slug", { duration: "7d" });
  const forever = await service.create("owner", "slug", { duration: "never" });
  advance(7 * day - 1);
  assert.equal((await service.preview(week.token, guest)).status, "ready");
  advance(1);
  assert.equal((await service.preview(week.token, guest)).status, "invalid");
  await rejects(service.accept(week.token, guest), "not-found");
  advance(1000 * day);
  assert.equal((await service.preview(forever.token, guest)).status, "ready");
  await service.revoke("owner", "slug", "1");
  assert.equal((await service.preview(forever.token, guest)).status, "invalid");
  assert.equal((await service.preview("unknown", guest)).status, "invalid");
});

test("observers read documents but every document mutation is forbidden", async () => {
  const { access } = setup({ observer: "observer" });
  const called = [];
  const repository = new Proxy({}, { get: (_target, name) => async () => {
    called.push(name);
    return name === "list" ? { folders: [], entries: [] } : [];
  } });
  const documents = createDocumentService(repository, access, { find: async () => ({ id: "project", name: "Project" }) });
  const base = "/workspaces/:slug/projects/:projectId/documents";
  const app = new Hono().route(base, createDocumentRoutes(documents, async () => ({ id: "observer" })));
  const id = "b0fae922-900b-4f3a-8bc9-3bd7529aa2e1";
  const send = (method, path, body) => app.request(`http://localhost/workspaces/slug/projects/${id}/documents${path}`, {
    method, ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  assert.equal((await send("GET", "")).status, 200);
  called.length = 0;
  for (const [method, path, body] of [
    ["POST", "", { folderId: null, title: "x" }],
    ["PUT", `/${id}`, { title: "x", body: "", baseRevision: 1, requestId: id }],
    ["DELETE", `/${id}`],
    ["POST", "/folders", { parentId: null, name: "x" }],
    ["PATCH", `/folders/${id}`, { name: "x" }],
    ["DELETE", `/folders/${id}`],
    ["PATCH", `/placement/entries/${id}`, { parentId: null }],
    ["POST", `/trash/${id}`, {}],
    ["POST", `/${id}/versions`, { revision: 1, message: "x" }],
    ["POST", `/${id}/versions/restore`, { revision: 1, source: 1 }],
  ]) {
    assert.equal((await send(method, path, body)).status, 403, `${method} ${path}`);
  }
  assert.deepEqual(called, []);
});

test("anyone who can view the workspace can look up where a document moved", async () => {
  const { access } = setup({ observer: "observer" });
  const project = { id: "other", name: "Other" };
  const asked = [];
  const documents = createDocumentService({
    transaction: async (scope, work) => work({ findMovedProject: async (id) => { asked.push([scope.projectId, id]); return project; } }),
  }, access, { find: async (_workspace, id) => ({ id, name: "Project" }) });
  const projectId = "5d0c3a52-6c5e-4a0e-9a53-0a4f4be0c7d1";
  const target = { userId: "observer", slug: "slug", projectId };
  const id = "b0fae922-900b-4f3a-8bc9-3bd7529aa2e1";
  assert.deepEqual(await documents.findMovedProject(target, id), project);
  assert.equal(await documents.findMovedProject(target, "not-a-uuid"), undefined);
  await rejects(documents.findMovedProject({ ...target, userId: "stranger" }, id), "not-found");
  assert.equal(await documents.findMovedProject({ ...target, projectId: "not-a-uuid" }, id), undefined);
  assert.deepEqual(asked, [[projectId, id]]);
});

test("a moved document is still found and saved after its old project is deleted", async () => {
  const { access } = setup({ member: "member", observer: "observer" });
  const project = { id: "other", name: "Other" };
  const id = "b0fae922-900b-4f3a-8bc9-3bd7529aa2e1";
  let moved = project;
  const documents = createDocumentService({
    transaction: async (_scope, work) => work({ findMovedProject: async () => moved }),
  }, access, { find: async () => undefined });
  const target = { userId: "member", slug: "slug", projectId: "5d0c3a52-6c5e-4a0e-9a53-0a4f4be0c7d1" };
  const save = (userId) => documents.save({ ...target, userId }, id, 1, id, { title: "x", body: "" });
  assert.deepEqual(await documents.findMovedProject({ ...target, userId: "observer" }, id), project);
  assert.deepEqual(await save("member"), { status: "moved", project });
  await rejects(save("observer"), "forbidden");
  await rejects(save("stranger"), "not-found");
  await rejects(documents.findMovedProject({ ...target, userId: "stranger" }, id), "not-found");
  // 移されていない文書は、プロジェクトと一緒に削除されている。
  moved = undefined;
  assert.equal(await documents.findMovedProject(target, id), undefined);
  await rejects(save("member"), "not-found");
  await rejects(documents.list(target), "not-found");
});

test("image types come from the content and SVG is rejected", () => {
  assert.equal(detectImageType(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), "image/png");
  assert.equal(detectImageType(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
  assert.equal(detectImageType(Buffer.from("RIFF0000WEBPVP8 ")), "image/webp");
  for (const text of ["", "<svg xmlns='http://www.w3.org/2000/svg'/>", "RIFF0000WAVE"]) {
    assert.equal(detectImageType(Buffer.from(text)), undefined);
  }
});

test("copying reports failure instead of throwing where the clipboard is missing or refused", async (context) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  context.after(() => previous ? Object.defineProperty(globalThis, "navigator", previous) : delete globalThis.navigator);
  const copyWith = (clipboard) => {
    Object.defineProperty(globalThis, "navigator", { value: { clipboard }, configurable: true });
    return copyText("link");
  };
  assert.equal(await copyWith(undefined), false);
  assert.equal(await copyWith({ writeText: async () => { throw new Error("denied"); } }), false);
  const copied = [];
  assert.equal(await copyWith({ writeText: async (text) => { copied.push(text); } }), true);
  assert.deepEqual(copied, ["link"]);
});

test("login return paths stay on this site", () => {
  for (const path of ["/", "/invite/token", "/w/slug/p/id/documents?document=1"]) assert.equal(safeNextPath(path), path);
  for (const path of [undefined, ["/a"], "", "w", "//evil.example", "/\\evil.example", "/\t/evil.example", "/.//evil.example",
    "https://evil.example", "javascript:alert(1)"]) {
    assert.equal(safeNextPath(path), "/", String(path));
  }
  assert.equal(withNextPath("/login", "/"), "/login");
  assert.equal(withNextPath("/login", "/invite/a?b=1"), "/login?next=%2Finvite%2Fa%3Fb%3D1");
});
