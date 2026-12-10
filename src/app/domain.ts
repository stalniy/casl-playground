export const roles = ['viewer', 'manager', 'admin'] as const;
export type Role = typeof roles[number];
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
