import { APIError } from "better-auth/api";
import { organization } from "better-auth/plugins/organization";
import { createAccessControl } from "better-auth/plugins/access";
import { adminAc, defaultStatements, memberAc, ownerAc } from "better-auth/plugins/organization/access";
import { isWorkspaceRole } from "../../domain/workspaces/workspaces";
import { createSlug } from "../workspaces/slug";

const observer = createAccessControl(defaultStatements).newRole({ organization: [], member: [], invitation: [], team: [], ac: [] });

function rejectPersonal(workspace: Record<string, unknown>) {
  if (workspace.kind !== "team") throw new APIError("FORBIDDEN", { message: "Personal workspaces cannot be changed" });
}

// 指定しないと 100 人で止まる。
export const membershipLimit = 100_000;

// チーム・メンバー・ロールの管理をプラグインに任せ、アプリの決まりに合わない操作をフックで止める。
export const organizationPlugin = organization({
  roles: { owner: ownerAc, admin: adminAc, member: memberAc, observer },
  membershipLimit,
  schema: {
    organization: {
      additionalFields: {
        kind: { type: "string", required: false, input: false, defaultValue: "team" },
      },
    },
  },
  organizationHooks: {
    // slug は必ずサーバーで作り、あとから変えられないようにする。
    beforeCreateOrganization: async () => ({ data: { slug: createSlug() } }),
    beforeUpdateOrganization: async ({ organization: changes }) => {
      if (changes.slug !== undefined) throw new APIError("BAD_REQUEST", { message: "The slug cannot be changed" });
    },
    beforeDeleteOrganization: async ({ organization: workspace }) => rejectPersonal(workspace),
    beforeAddMember: async ({ organization: workspace }) => rejectPersonal(workspace),
    beforeUpdateMemberRole: async ({ organization: workspace, newRole }) => {
      rejectPersonal(workspace);
      // "member,observer" のような複数のロールは受け付けない。
      if (!isWorkspaceRole(newRole)) throw new APIError("BAD_REQUEST", { message: "A member must have exactly one role" });
    },
    // 招待は自作の招待リンクだけで扱う。
    beforeCreateInvitation: async () => {
      throw new APIError("FORBIDDEN", { message: "Use invite links instead" });
    },
  },
});
