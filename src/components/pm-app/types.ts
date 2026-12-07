import type { RequestDraft } from '../../app/client';
import type { Action, Project, ResourceType, Workspace } from '../../app/domain';
import type { inspectAbility } from '../../auth/enforcement';

export type Resource = { type: ResourceType; id: string };
export type Decide = (action: Action, type: ResourceType, record?: Workspace | Project) => ReturnType<typeof inspectAbility>;
export type RecordEditor = { type: ResourceType; record?: Workspace | Project; remove?: boolean };
export type AppDialog =
  | { kind: 'record'; editor: RecordEditor }
  | { kind: 'workspace-members'; workspace: Workspace }
  | { kind: 'project-members'; project: Project }
  | { kind: 'add-user' };
export type AppOperation = `${'create' | 'update' | 'delete'}-${Lowercase<ResourceType>}` | 'add-user' | 'edit-relationship';

export type MutateApp = (draft: RequestDraft, operation: AppOperation) => void;

export interface ProjectViewActions {
  decide: Decide;
  disabled: boolean;
  showMembers: boolean;
  openDialog: (dialog: AppDialog) => void;
}
