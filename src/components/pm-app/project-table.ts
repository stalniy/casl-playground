import { html, nothing } from 'lit';
import { repeat } from 'lit/directives/repeat.js';
import type { Project, ResourceType, Workspace } from '../../app/domain';
import { actionButton } from './permitted-button';
import type { ProjectViewActions, Resource } from './types';

interface ProjectTableView extends ProjectViewActions {
  resource?: Resource;
  inspectResource: (type: ResourceType, record: Workspace | Project) => void;
}

export function projectTable(view: ProjectTableView, projects: Project[], workspaces: Map<string, Workspace>, allProjects: boolean) {
  const showMembers = view.showMembers;
  const { decide } = view;
  const canButton = actionButton(view.disabled);
  return html`<table
      class="project-table ${showMembers ? 'with-members' : ''}"
      aria-labelledby="project-list-heading"
    >
      <thead><tr><th scope="col">Project</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
      <tbody>
        ${repeat(projects, project => project.id, project => {
        const chosen = view.resource?.type === 'Project' && view.resource.id === project.id;
        const workspace = workspaces.get(project.workspaceId);
        return html`<tr class="project-row ${chosen ? 'chosen' : ''}">
            <th scope="row">
              <button
                class="project-name"
                title="Inspect resource attributes"
                aria-pressed=${chosen}
                @click=${() => view.inspectResource('Project', project)}
              >${project.name}</button>
            ${allProjects ? html`<small class="project-workspace">${workspace?.name ?? 'Restricted workspace'}</small>` : nothing}
            </th>
            <td><span
                class="project-status"
                data-status=${project.status}
              >${project.status}</span></td>
            <td><div class="project-actions">
                ${showMembers ? canButton('Members', decide('manage', 'Workspace', workspace),
              () => view.openDialog({ kind: 'project-members', project }),
              { icon: 'members', className: 'project-members-action', unavailable: workspace ? undefined : 'This workspace is restricted.' }) : nothing}
                ${canButton('Edit project', decide('update', 'Project', project),
              () => view.openDialog({ kind: 'record', editor: { type: 'Project', record: project } }), { icon: 'edit', iconOnly: true })}
                ${canButton('Delete project', decide('delete', 'Project', project),
              () => view.openDialog({ kind: 'record', editor: { type: 'Project', record: project, remove: true } }),
              { icon: 'delete', className: 'danger', iconOnly: true })}
              </div></td>
          </tr>`;
      })}
      </tbody>
    </table>`;
}
