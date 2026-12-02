export const roles = ['viewer', 'projectAdmin', 'workspaceAdmin'] as const;
export type Role = typeof roles[number];
export type ResourceType = 'Project' | 'Workspace';
export type Action = 'read' | 'create' | 'update' | 'delete' | 'manage';
export type RelationshipMode = 'denormalized' | 'sql';
export type ScenarioId = 'claims' | 'actions' | 'rbac' | 'abac' | 'rebac';

export interface Identity {
  id: string;
  name: string;
  role: Role;
  tenantId: string;
}

export interface UserDirectory {
  users: Identity[];
  tenants: string[];
}

export interface Workspace {
  id: string;
  name: string;
  tenantId: string;
}

export interface Membership {
  userId: string;
  role: 'projectAdmin';
}

export interface Project extends Workspace {
  workspaceId: string;
  status: 'active' | 'planning' | 'archived';
  projectAdminIds: string[];
  workspaceMemberIds: string[];
  memberships: Membership[];
}

export interface Seed {
  identities: Identity[];
  workspaces: Workspace[];
  projects: Project[];
}
