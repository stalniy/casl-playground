import { html, nothing } from "lit";
import type { RequestDraft, Selection } from "../services/client";
import type { Identity } from "../../app/domain";
import { json } from "../shared/json";

interface ComposerView {
  apiBase: string;
  draft: RequestDraft;
  replay?: Selection;
  identity: string;
  users?: Identity[];
  usersFailed: boolean;
  ready: boolean;
  send: (event: SubmitEvent) => void;
  cancel: () => void;
  updateDraft: (draft: RequestDraft) => void;
}

export function requestComposer(view: ComposerView) {
  const { draft, replay, identity, users } = view;
  const methods = ["GET", "POST", "PATCH", "DELETE", "PUT", "HEAD", "OPTIONS"];
  if (!methods.includes(draft.method)) methods.push(draft.method);
  return html`<form class="composer" @submit=${view.send}>
      <div class="group">
        <label>Send as
          <select name="identity" ?disabled=${!users} required>
            ${users
              ? html`
                ${users.some(user => user.id === identity)
                  ? nothing
                  : html`<option
                      value=${identity}
                      selected
                    >${identity}</option>`}
                ${users.map(user => html`<option
                    value=${user.id}
                    ?selected=${user.id === identity}
                  >${user.name} (${user.role})</option>`)}`
              : html`<option>${view.usersFailed ? "Users unavailable" : "Loading users…"}</option>`}
          </select>
        </label>
        <label>Method
          <select
            name="method"
            .value=${draft.method}
            @change=${(event: Event) => view.updateDraft({ ...draft, method: (event.target as HTMLSelectElement).value })}
          >
            ${methods.map(method =>
              html`<option
                  value=${method}
                  ?selected=${method === draft.method}
                >${method}</option>`)}
          </select>
        </label>
        <label class="path">Path within ${view.apiBase}
          <input
            name="path"
            required
            autofocus
            .value=${draft.path}
            @input=${(event: Event) => view.updateDraft({ ...draft, path: (event.target as HTMLInputElement).value })}
          >
        </label>
      </div>
      <div class="payload">
        <label>JSON body<textarea
name="body"
?disabled=${draft.method === "GET" || draft.method === "HEAD"}
.value=${draft.body ?? ""}
@input=${(event: Event) => view.updateDraft({ ...draft, body: (event.target as HTMLTextAreaElement).value })}
></textarea></label>
        <label>Request headers (JSON object)<textarea
name="headers"
placeholder='{"accept":"application/json"}'
.value=${draft.headers ? json(draft.headers) : ""}
></textarea></label>
      </div>
      ${replay ? html`<small>Uses the captured scenario (${replay.scenario}).</small>` : nothing}
      <div class="dialog-actions">
        <button class="btn" type="button" @click=${view.cancel}>Cancel</button>
        <button class="btn primary" ?disabled=${!view.ready || !users}>Send request</button>
      </div>
    </form>`;
}
