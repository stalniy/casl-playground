import { html, nothing } from 'lit';
import { ifDefined } from 'lit/directives/if-defined.js';
import { repeat } from 'lit/directives/repeat.js';
import type { Project, Workspace } from '../../app/domain';
import { icon } from '../shared/icon';
import { actionButton } from './permitted-button';
import type { ProjectViewActions } from './types';

interface WorkspaceNavigationView extends ProjectViewActions {
  workspaces: Workspace[];
  projects: Project[];
  workspaceId: string;
  loading: boolean;
  selectWorkspace: (id: string) => void;
}

export function workspaceNavigation(view: WorkspaceNavigationView, counts: Map<string, number>) {
  const entries = [{ id: '', name: 'All projects' }, ...view.workspaces];
  const { decide } = view;
  const canButton = actionButton(view.disabled);
  return html`<div class="workspace-navigation">
      <div class="workspace-nav-head">
        <h3 id="workspace-navigation-heading">Workspaces</h3>
        <select class="workspace-selector" aria-label="Workspace" .value=${view.workspaceId}
          ?disabled=${view.disabled}
          @change=${(event: Event) => view.selectWorkspace((event.target as HTMLSelectElement).value)}>
          ${entries.map(({ id, name }) => html`<option
              value=${id}
              ?selected=${view.workspaceId === id}
            >${name}</option>`)}
        </select>
        ${canButton('New workspace', decide('create', 'Workspace'),
        () => view.openDialog({ kind: 'record', editor: { type: 'Workspace' } }), { icon: 'plus', iconOnly: true })}
      </div>
      <nav class="workspace-links" aria-labelledby="workspace-navigation-heading">
        ${repeat(entries, entry => entry.id, ({ id, name }) => {
        const count = id ? counts.get(id) ?? 0 : view.projects.length;
        return html`<button
            class="workspace-link"
            aria-current=${ifDefined(view.workspaceId === id ? 'true' : undefined)}
            aria-description=${ifDefined(view.loading ? undefined : `${count} visible ${count === 1 ? 'project' : 'projects'}`)}
            title=${name}
            ?disabled=${view.disabled}
            @click=${() => view.selectWorkspace(id)}
          >
            ${icon(id ? 'folder' : 'projects')}<span class="workspace-link-name">${name}</span>
            ${view.loading ? nothing : html`<span
                class="workspace-count"
                aria-hidden="true"
              >${count}</span>`}
          </button>`;
      })}
      </nav>
    </div>`;
}
