import type { Identity } from "../../../app/domain";

const identities: Identity[] = [
  { id: "alice", name: "Alice Morgan", role: "projectAdmin", tenantId: "tenant-1" },
  { id: "noah", name: "Noah Kim", role: "projectAdmin", tenantId: "tenant-2" },
  { id: "maya", name: "Maya Patel", role: "viewer", tenantId: "tenant-1" },
  { id: "eli", name: "Eli Brooks", role: "workspaceAdmin", tenantId: "tenant-1" },
];

const workspaces = [
  { id: "platform", name: "Platform", tenantId: "tenant-1" },
  { id: "design", name: "Design", tenantId: "tenant-1" },
  { id: "orbit", name: "Orbit", tenantId: "tenant-2" },
];

const projects: Project[] = [
  { id: "atlas", name: "Atlas API", status: "active", workspaceId: "platform", tenantId: "tenant-1", memberships: [{ userId: "alice", tenantId: "tenant-1", role: "projectAdmin" }] },
  { id: "studio", name: "Design System", status: "planning", workspaceId: "design", tenantId: "tenant-1", memberships: [{ userId: "alice", tenantId: "tenant-1", role: "projectAdmin" }] },
  { id: "beacon", name: "Beacon Dashboard", status: "active", workspaceId: "platform", tenantId: "tenant-1", memberships: [{ userId: "maya", tenantId: "tenant-1", role: "projectAdmin" }] },
  { id: "orbit-launch", name: "Orbit Launch", status: "active", workspaceId: "orbit", tenantId: "tenant-2", memberships: [{ userId: "noah", tenantId: "tenant-2", role: "projectAdmin" }] },
];

export const defaultSeeds = {
  users: identities.map(user => ({ ...user })),
  workspaces: workspaces.map(workspace => ({ ...workspace })),
  projects: projects.map(project => ({
    id: project.id,
    name: project.name,
    status: project.status,
    workspaceId: project.workspaceId,
    tenantId: project.tenantId,
  })),
  project_memberships: projects.flatMap(project =>
    project.memberships.map(member => ({ projectId: project.id, ...member }))),
  workspace_memberships: [
    { workspaceId: "platform", userId: "alice", tenantId: "tenant-1" },
    { workspaceId: "platform", userId: "maya", tenantId: "tenant-1" },
    { workspaceId: "design", userId: "maya", tenantId: "tenant-1" },
    { workspaceId: "orbit", userId: "noah", tenantId: "tenant-2" },
  ],
} satisfies Record<string, Record<string, unknown>[]>;

interface Workspace {
  id: string;
  name: string;
  tenantId: string;
}

interface Membership {
  userId: string;
  tenantId: string;
  role: "projectAdmin";
}

interface Project extends Workspace {
  workspaceId: string;
  status: "active" | "planning" | "archived";
  memberships: Membership[];
}
