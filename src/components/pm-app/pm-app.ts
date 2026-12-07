import { html, nothing } from 'lit';
import type { Identity, Project, ResourceType, Workspace } from '../../app/domain';
import { docsLink } from '../shared/docs-link';
import { icon } from '../shared/icon';
import { actionButton } from './permitted-button';
import { projectTable } from './project-table';
import { workspaceNavigation } from './workspace-navigation';
import type { ProjectViewActions, Resource } from './types';

interface PmAppView extends ProjectViewActions {
  active: boolean;
  loading: boolean;
  directoryAvailable: boolean;
  user: Identity;
  users: Identity[];
  projects: Project[];
  workspaces: Workspace[];
  workspaceId: string;
  workspaceProjects?: Project[];
  workspaceError: string;
  resource?: Resource;
  selectIdentity: (id: string) => void;
  selectWorkspace: (id: string) => void;
  retryWorkspace: () => void;
  inspectResource: (type: ResourceType, record: Workspace | Project) => void;
}

export function pmApp(view: PmAppView) {
  const { user } = view;
  return html`<section
      class="panel application"
      data-active=${view.active}
      aria-labelledby="app-heading"
    >
      <div class="panel-head">
        <h2 id="app-heading">${icon('layout')} Application</h2>
        <div class="group">${docsLink('guide/intro/#checking-logic', 'Check permissions')}</div>
      </div>
      <div class="identity">
        <label>Acting as <select aria-label="Current user" @change=${(event: Event) => {
    view.selectIdentity((event.target as HTMLSelectElement).value);
          }}>${view.users.map(identity => html`<option
              value=${identity.id}
              ?selected=${identity.id === user.id}
            >${identity.name} (${identity.role})</option>`)}</select></label>
        <div class="group">
          <span class="pill good">${user.role}</span><span class="pill">${user.tenantId}</span>
          <button
            class="app-action"
            type="button"
            aria-haspopup="dialog"
            ?disabled=${view.disabled || !view.directoryAvailable}
            @click=${() => view.openDialog({ kind: 'add-user' })}
          >${icon('plus')}Add user</button>
        </div>
      </div>
      ${projectsView(view)}
    </section>`;
}

function projectsView(view: PmAppView) {
  const workspaces = new Map(view.workspaces.map(row => [row.id, row]));
  const workspace = workspaces.get(view.workspaceId);
  const projects = workspace ? view.workspaceProjects : view.projects;
  const loading = view.loading || (projects === undefined && !view.workspaceError);
  const counts = new Map<string, number>();
  for (const project of view.projects) counts.set(project.workspaceId, (counts.get(project.workspaceId) ?? 0) + 1);
  const { decide } = view;
  const canButton = actionButton(view.disabled);
  return html`<div class="project-manager">
      ${workspaceNavigation(view, counts)}
      <div class="project-content">
        ${workspace ? workspaceHeading(view, workspace) : nothing}
        <header class="project-list-head">
          <div>
          ${workspace ? html`<h4 id="project-list-heading">Projects</h4>` : html`<h3 id="project-list-heading">All projects</h3>`}
          ${!loading && projects ? html`<p class="meta">${projects.length} visible ${projects.length === 1 ? 'project' : 'projects'}</p>` : nothing}
          </div>
          ${canButton('New project', decide('create', 'Project'),
          () => view.openDialog({ kind: 'record', editor: { type: 'Project' } }),
          { icon: 'plus', className: 'primary', unavailable: workspace && workspace.tenantId !== view.user.tenantId
            ? 'You can only create projects in your tenant.' : undefined })}
        </header>
        ${view.workspaceError && workspace ? html`<div class="project-list-state">
            <p role="alert">Couldn’t load projects. ${view.workspaceError}</p>
            <button @click=${view.retryWorkspace}>Retry</button>
          </div>` : loading ? html`<p
              class="project-list-state"
              role="status"
            >Loading projects…</p>`
        : projects?.length ? projectTable(view, projects, workspaces, !workspace)
        : html`<p class="project-list-state">No projects visible to this identity.</p>`}
      </div>
    </div>`;
}


function workspaceHeading(view: ProjectViewActions, workspace: Workspace) {
  const editor = { type: 'Workspace', record: workspace } as const;
  const { decide } = view;
  const canButton = actionButton(view.disabled);
  return html`<header class="workspace-heading">
      <div>
        <h3>${workspace.name}</h3>
        <p class="meta">Tenant · ${workspace.tenantId}</p>
      </div>
      <div class="workspace-actions">
        ${canButton('Settings', decide('update', 'Workspace', workspace),
        () => view.openDialog({ kind: 'record', editor }), { icon: 'edit' })}
        ${view.showMembers ? canButton('Workspace members', decide('manage', 'Workspace', workspace),
        () => view.openDialog({ kind: 'workspace-members', workspace }), { icon: 'members' }) : nothing}
        ${canButton('Delete workspace', decide('delete', 'Workspace', workspace),
        () => view.openDialog({ kind: 'record', editor: { ...editor, remove: true } }),
        { icon: 'delete', className: 'danger', iconOnly: true })}
      </div>
    </header>`;
}
