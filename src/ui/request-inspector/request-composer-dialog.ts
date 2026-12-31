import { html, nothing } from "lit";
import { map } from "lit/directives/map.js";
import type { RequestDraft, Selection } from "../services/client.ts";
import type { Identity } from "../../app/domain.ts";
import { json } from "../shared/json.ts";
import { modal } from "../playground/dialog.ts";

export interface ComposerDialogView {
  apiBase: string;
  draft: RequestDraft;
  replay?: Selection;
  identity: string;
  users?: Identity[];
  usersFailed: boolean;
  ready: boolean;
  error: string;
  send: (identity: string, headers: string) => void;
  cancel: () => void;
  updateDraft: (draft: RequestDraft) => void;
}

export function requestComposerDialog(view?: ComposerDialogView) {
  const actions = {
    ready: view?.ready ?? false,
    busy: false,
    dismiss: (event?: Event) => {
      event?.preventDefault();
      view?.cancel();
    },
  };
  return modal(view && "composer", view && {
    title: "Compose request",
    wide: true,
    body: composerForm(view),
  }, view?.error ?? "", actions);
}

function composerForm(view: ComposerDialogView) {
  const { draft, replay, identity, users } = view;
  const methods = ["GET", "POST", "PATCH", "DELETE", "PUT", "HEAD", "OPTIONS"];
  if (!methods.includes(draft.method)) methods.push(draft.method);
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget as HTMLFormElement);
    const identity = data.get("identity");
    if (typeof identity === "string")
      view.send(identity, String(data.get("headers") ?? ""));
  };
  const changeMethod = (event: Event) =>
    view.updateDraft({ ...draft, method: (event.target as HTMLSelectElement).value });
  const changePath = (event: Event) =>
    view.updateDraft({ ...draft, path: (event.target as HTMLInputElement).value });
  const changeBody = (event: Event) =>
    view.updateDraft({ ...draft, body: (event.target as HTMLTextAreaElement).value });
  return html`
    <form class="composer" @submit=${submit}>
      <div class="group">
        <label>Send as
          <select name="identity" ?disabled=${!users} required>
            ${users
              ? html`
                ${users.some(user => user.id === identity)
                  ? nothing
                  : html`
                    <option
                      value=${identity}
                      selected
                    >${identity}</option>`}
                ${map(users, user => html`
                  <option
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
            @change=${changeMethod}
          >
            ${map(methods, method =>
              html`
                <option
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
            @input=${changePath}
          >
        </label>
      </div>
      <div class="payload">
        <label>JSON body<textarea
name="body"
?disabled=${draft.method === "GET" || draft.method === "HEAD"}
.value=${draft.body ?? ""}
@input=${changeBody}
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
