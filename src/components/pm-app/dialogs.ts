import { html, nothing } from 'lit';
import { roles, type Identity, type Project, type Role, type Workspace } from '../../app/domain';
import { json } from '../shared/json';
import { dialogActions, type DialogActions, type DialogContent } from '../playground/dialog';
import type { AppDialog, MutateApp, RecordEditor } from './types';

interface AppDialogView extends DialogActions {
  users: Identity[];
  user: Identity;
  workspaces: Workspace[];
  projects: Project[];
  workspaceId: string;
  tenants: string[];
  mutate: MutateApp;
}

const roleLabels: Record<Role, string> = { viewer: 'Viewer', projectAdmin: 'Project admin', workspaceAdmin: 'Workspace admin' };

export function appDialog(dialog: AppDialog, view: AppDialogView): DialogContent {
  switch (dialog.kind) {
    case 'record': {
      const { type, record, remove } = dialog.editor;
      return {
        title: remove ? `Delete ${record?.name}?` : `${record ? 'Edit' : 'New'} ${type.toLowerCase()}`,
        confirm: remove, body: recordEditor(view, dialog.editor),
      };
    }
    case 'workspace-members':
      return { title: `Workspace members · ${dialog.workspace.name}`, body: workspaceMembers(view, dialog.workspace) };
    case 'project-members':
      return { title: `Project members · ${dialog.project.name}`, body: projectMembers(view, dialog.project) };
    case 'add-user':
      return { title: 'Add user', body: addUserForm(view) };
  }
}

function recordEditor(view: AppDialogView, editor: RecordEditor) {
  const { type, record, remove } = editor;
  const table = type === 'Project' ? 'projects' : 'workspaces';
  const path = `/${table}${record ? `/${record.id}` : ''}`;
  const creatingProject = !record && type === 'Project';
  const parents = new Map<string, string>();
  if (creatingProject) {
    for (const workspace of view.workspaces) {
      if (workspace.tenantId === view.user.tenantId) parents.set(workspace.id, workspace.name);
    }
    for (const project of view.projects) {
      if (project.tenantId === view.user.tenantId && !parents.has(project.workspaceId)) {
        parents.set(project.workspaceId, `Restricted workspace · ${project.name}`);
      }
    }
  }
  return html`<form @submit=${(event: SubmitEvent) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget as HTMLFormElement);
    const changes: Record<string, string> = { name: String(form.get('name') ?? '') };
    if (form.has('status')) changes.status = String(form.get('status'));
    if (form.has('workspace')) changes.workspaceId = String(form.get('workspace'));
    void view.mutate({ method: remove ? 'DELETE' : record ? 'PATCH' : 'POST', path, body: remove ? undefined : json(changes) },
      `${remove ? 'delete' : record ? 'update' : 'create'}-${type === 'Project' ? 'project' : 'workspace'}`);
  }}>
    ${remove ? html`<p id="dialog-description">Delete this ${type.toLowerCase()} from the current scenario.</p>` : html`<div class="group">
        <label class="growing-field">Name <input
            name="name"
            required
            autofocus
            maxlength="80"
            .value=${record?.name ?? ''}
          ></label>
      ${record && 'status' in record ? html`<label>Status <select name="status">
        ${['active', 'planning', 'archived'].map(item => html`<option ?selected=${item === record.status}>${item}</option>`)}
          </select></label>` : nothing}
      ${creatingProject ? html`<label>Workspace <select name="workspace" required>
            ${parents.size ? [...parents].map(([id, name]) => html`<option
                value=${id}
                ?selected=${id === view.workspaceId}
              >${name}</option>`)
          : html`<option value="">No workspace in your tenant is visible</option>`}
          </select></label>` : nothing}
      </div>`}
      ${dialogActions(view, remove ? 'Confirm delete' : 'Save', remove, creatingProject && !parents.size)}
    </form>`;
}

function workspaceMembers(view: AppDialogView, workspace: Workspace) {
  const people = view.users.filter(person => person.tenantId === workspace.tenantId);
  return html`<form @submit=${(event: SubmitEvent) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget as HTMLFormElement);
    const userId = String(form.get('user'));
    const enabled = form.get('operation') === 'grant';
    const body = { kind: 'workspaceMember', userId, enabled };
    void view.mutate({ method: 'PATCH', path: `/workspaces/${workspace.id}/relationships`, body: json(body) }, 'edit-relationship');
  }}>
      <div class="group">
        <label>User<select
            name="user"
            autofocus
          >${people.map(user => html`<option value=${user.id}>${user.name}</option>`)}</select></label>
        <label>Change<select name="operation"><option value="grant">Grant</option><option value="revoke">Revoke</option></select></label>
      </div>
      ${dialogActions(view, 'Apply change')}
    </form>`;
}

function projectMembers(view: AppDialogView, project: Project) {
  const people = view.users.filter(person => person.tenantId === project.tenantId);
  const names = new Map(people.map(person => [person.id, person.name]));
  const memberIds = new Set(project.memberships.map(member => member.userId));
  const available = people.filter(person => !memberIds.has(person.id));
  const change = (userId: string, enabled: boolean) => {
    const body = { kind: 'projectAdmin', projectId: project.id, userId, enabled };
    void view.mutate({ method: 'PATCH', path: `/workspaces/${project.workspaceId}/relationships`, body: json(body) }, 'edit-relationship');
  };
  return html`
    <h3 id="project-admins-heading">Project admins</h3>
    ${memberIds.size ? html`<ul
        class="project-member-list"
        role="list"
        aria-labelledby="project-admins-heading"
      >
        ${[...memberIds].map(id => {
        const name = names.get(id) ?? id;
        return html`<li><span>${name}</span>
            <button type="button" class="danger" aria-label=${`Remove ${name}`}
              ?disabled=${view.busy || !view.ready} @click=${() => change(id, false)}>Remove</button>
          </li>`;
      })}
      </ul>` : html`<p class="meta">No project admins yet.</p>`}
    ${available.length ? html`<form
        class="project-member-form"
        @submit=${(event: SubmitEvent) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget as HTMLFormElement);
      const userId = form.get('user');
      if (typeof userId === 'string') change(userId, true);
    }}
      >
        <div class="group">
          <label class="growing-field">User<select
              name="user"
              required
              autofocus
              ?disabled=${view.busy}
            >
              <option value="" selected disabled>Choose a user</option>
          ${available.map(person => html`<option value=${person.id}>${person.name}</option>`)}
            </select></label>
        </div>
        ${dialogActions(view, 'Add project admin')}
      </form>` : html`
        <p class="meta project-member-form">Everyone in this tenant is already a project admin.</p>
        <div class="dialog-actions">
          <button
            type="button"
            ?disabled=${view.busy}
            @click=${() => view.dismiss()}
          >Close</button>
        </div>
    `}
  `;
}

function addUserForm(view: AppDialogView) {
  const tenants = view.tenants;
  return html`<form class="add-user-form" @submit=${(event: SubmitEvent) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget as HTMLFormElement);
    const body = { name: form.get('name'), role: form.get('role'), tenantId: form.get('tenant') };
    void view.mutate({ method: 'POST', path: '/users', body: json(body) }, 'add-user');
  }}>
      <label>Name <input
          name="name"
          required
          autofocus
          maxlength="80"
          ?disabled=${view.busy}
        ></label>
      <div class="group">
        <label class="growing-field">Role <select name="role" ?disabled=${view.busy}>
        ${roles.map(role => html`<option value=${role}>${roleLabels[role]}</option>`)}
          </select></label>
        <label class="growing-field">Tenant <select name="tenant" ?disabled=${view.busy}>
            ${tenants.map(tenant => html`<option
                value=${tenant}
                ?selected=${tenant === view.user.tenantId}
              >${tenant}</option>`)}
          </select></label>
      </div>
      ${dialogActions(view, 'Add user', false, !tenants.length)}
    </form>`;
}
