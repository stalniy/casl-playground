import { seed } from "../../scenarios/seed";

export const defaultSeeds: Record<string, Record<string, unknown>[]> = {
  users: seed.identities.map(user => ({ ...user })),
  workspaces: seed.workspaces.map(workspace => ({ ...workspace })),
  projects: seed.projects.map(project => ({
    id: project.id,
    name: project.name,
    status: project.status,
    workspaceId: project.workspaceId,
    tenantId: project.tenantId,
  })),
  project_memberships: seed.projects.flatMap(project =>
    project.memberships.map(member => ({
      projectId: project.id,
      tenantId: project.tenantId,
      ...member,
    }))),
  workspace_memberships: seed.workspaceMembers,
};
