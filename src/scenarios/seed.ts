import type { Identity, Project, Seed } from '../app/domain';

const identities: Identity[] = [
  { id: 'alice', name: 'Alice Morgan', role: 'projectAdmin', tenantId: 'tenant-1' },
  { id: 'noah', name: 'Noah Kim', role: 'projectAdmin', tenantId: 'tenant-2' },
  { id: 'maya', name: 'Maya Patel', role: 'viewer', tenantId: 'tenant-1' },
  { id: 'eli', name: 'Eli Brooks', role: 'workspaceAdmin', tenantId: 'tenant-1' },
];

const workspaces = [
  { id: 'platform', name: 'Platform', tenantId: 'tenant-1' },
  { id: 'design', name: 'Design', tenantId: 'tenant-1' },
  { id: 'orbit', name: 'Orbit', tenantId: 'tenant-2' },
];

const projects: Project[] = [
  { id: 'atlas', name: 'Atlas API', status: 'active', workspaceId: 'platform', tenantId: 'tenant-1',
    projectAdminIds: ['alice'], workspaceMemberIds: ['alice', 'maya'], memberships: [{ userId: 'alice', role: 'projectAdmin' }] },
  { id: 'studio', name: 'Design System', status: 'planning', workspaceId: 'design', tenantId: 'tenant-1',
    projectAdminIds: ['alice'], workspaceMemberIds: ['maya'], memberships: [{ userId: 'alice', role: 'projectAdmin' }] },
  { id: 'beacon', name: 'Beacon Dashboard', status: 'active', workspaceId: 'platform', tenantId: 'tenant-1',
    projectAdminIds: ['maya'], workspaceMemberIds: ['alice', 'maya'], memberships: [{ userId: 'maya', role: 'projectAdmin' }] },
  { id: 'orbit-launch', name: 'Orbit Launch', status: 'active', workspaceId: 'orbit', tenantId: 'tenant-2',
    projectAdminIds: ['noah'], workspaceMemberIds: ['noah'], memberships: [{ userId: 'noah', role: 'projectAdmin' }] },
];

export const seed: Seed = { identities, workspaces, projects };
