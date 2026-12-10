import type { Identity } from '../app/domain';

const identities: Identity[] = [
  { id: 'alice', name: 'Alice Morgan', role: 'manager', tenantId: 'tenant-1' },
  { id: 'noah', name: 'Noah Kim', role: 'manager', tenantId: 'tenant-2' },
  { id: 'maya', name: 'Maya Patel', role: 'viewer', tenantId: 'tenant-1' },
  { id: 'eli', name: 'Eli Brooks', role: 'admin', tenantId: 'tenant-1' },
];
export const seed = { identities };
