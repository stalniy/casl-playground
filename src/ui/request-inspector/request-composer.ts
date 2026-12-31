import type { LitElement, ReactiveController } from "lit";
import { readResponse, replayDraft, type RequestDraft, type Selection } from "../services/client.ts";
import type { Identity, UserDirectory } from "../../app/domain.ts";
import type { HttpTrace } from "../../app/protocol.ts";
import { findScenario } from "../../app/scenarios.ts";
import { syncDialog } from "../playground/dialog.ts";
import { downloadResponse } from "../shared/download-response.ts";
import type { ComposerDialogView } from "./request-composer-dialog.ts";

type ComposerDialog = {
  replay?: { draft: RequestDraft; selection: Selection; users?: Identity[] };
};
type ComposerOperation = "compose" | "replay";

interface ComposerHost extends LitElement {
  apiBase: string;
  selection?: Selection;
  users: Identity[];
  ready: boolean;
  select(id: string | undefined): void;
}

export class InspectorRequestEvent extends CustomEvent<{
  draft: RequestDraft;
  operation: string;
  selection: Selection;
}> {
  response?: Promise<Response>;

  constructor(draft: RequestDraft, operation: string, selection: Selection) {
    super("inspector-request", { detail: { draft, operation, selection }, bubbles: true, composed: true });
  }
}

export class InspectorRefreshEvent extends Event {
  completion?: Promise<void>;

  constructor() {
    super("inspector-refresh", { bubbles: true, composed: true });
  }
}

export class RequestComposer implements ReactiveController {
  #dialog?: ComposerDialog;
  #error = "";
  #draft: RequestDraft = {
    method: "PATCH",
    path: "/projects/atlas",
    body: "{\n  \"name\": \"Atlas API updated\"\n}",
  };

  #message = "";
  #sendToken?: symbol;

  constructor(private readonly host: ComposerHost) {
    host.addController(this);
  }

  get message() {
    return this.#message;
  }

  hostUpdated() {
    if (this.host.isConnected) syncDialog(this.host.renderRoot, !!this.#dialog);
  }

  hostDisconnected() {
    this.#sendToken = undefined;
    this.close();
    syncDialog(this.host.renderRoot, false);
  }

  reset() {
    this.#sendToken = undefined;
    this.clearMessage();
    this.close();
  }

  clearMessage() {
    this.#setMessage("");
  }

  close() {
    if (this.#dialog) this.#notify({ interaction: "composer", open: false });
    this.#dialog = undefined;
    this.#error = "";
    this.host.requestUpdate();
  }

  open() {
    this.#openDialog({});
  }

  #openDialog(dialog: ComposerDialog) {
    this.#error = "";
    this.#dialog = dialog;
    this.#notify({ interaction: "composer", open: true });
    this.host.requestUpdate();
  }

  #notify(detail: Record<string, unknown>) {
    this.host.dispatchEvent(new CustomEvent("inspector-interaction", {
      detail,
      bubbles: true,
      composed: true,
    }));
  }

  #request(draft: RequestDraft, operation: string, selection: Selection) {
    const event = new InspectorRequestEvent(draft, operation, selection);
    this.host.dispatchEvent(event);
    if (!event.response) throw new Error("Inspector request was not handled.");
    return event.response;
  }

  get #apiBase() {
    return this.host.apiBase.replace(/\/+$/, "");
  }

  #listUsers(selection: Selection) {
    return this.#request({ method: "GET", path: "/users" }, "list-users", selection)
      .then(readResponse<UserDirectory>).then(directory => directory.users);
  }

  async #refresh() {
    const event = new InspectorRefreshEvent();
    this.host.dispatchEvent(event);
    if (!event.completion) throw new Error("Inspector refresh was not handled.");
    await event.completion;
  }

  #setMessage(message: string) {
    this.#message = message;
    this.host.requestUpdate();
  }

  async #send(draft: RequestDraft, operation: ComposerOperation, selection: Selection) {
    const token = Symbol();
    this.#sendToken = token;
    this.#notify({ interaction: operation });
    this.#setMessage("Sending request…");
    this.host.select(undefined);
    try {
      const response = await this.#request(draft, operation, selection);
      if (this.#sendToken === token) {
        this.host.select(response.headers.get("x-request-id") ?? undefined);
        this.#setMessage(`${draft.method} ${draft.path} · HTTP ${response.status}`);
      }
      const mutation = !["GET", "HEAD", "OPTIONS"].includes(draft.method);
      if (
        mutation
        && response.ok
        && selection.scenario === this.host.selection?.scenario
        && this.#sendToken === token
      )
        await this.#refresh();
      if (response.ok && response.headers.get("content-type")?.startsWith("application/sql"))
        await downloadResponse(response);
    }
    catch (error) {
      if (this.#sendToken === token)
        this.#setMessage(error instanceof Error ? error.message : String(error));
    }
  }

  #submit(identity: string, rawHeaders: string) {
    const dialog = this.#dialog;
    if (!dialog || !this.host.ready || !identity) return;
    const { replay } = dialog;
    const selection = { ...(replay?.selection ?? this.host.selection!), identity };
    const operation = replay ? "replay" : "compose";
    try {
      const headers = rawHeaders.trim() ? JSON.parse(rawHeaders) : {};
      if (
        !headers
        || typeof headers !== "object"
        || Array.isArray(headers)
        || Object.values(headers).some(value => typeof value !== "string")
      ) {
        throw new Error("Headers must be a JSON object with string values.");
      }
      const draft = { ...(replay?.draft ?? this.#draft), headers };
      if (!replay) this.#draft = draft;
      this.close();
      void this.#send(draft, operation, selection);
    }
    catch (error) {
      this.#error = error instanceof Error ? error.message : String(error);
      this.host.requestUpdate();
    }
  }

  async replay(trace: HttpTrace) {
    let selection: Selection | undefined;
    try {
      const scenario = findScenario(trace.scenario);
      if (!scenario) throw new Error("This request has no replayable scenario.");
      const draft = replayDraft(this.#apiBase, trace);
      selection = {
        session: this.host.selection!.session,
        scenario: scenario.id,
        identity: trace.identity,
      };
      this.#openDialog({ replay: { draft, selection } });
      if (scenario.id === this.host.selection!.scenario) return;
      const users = await this.#listUsers(selection);
      const dialog = this.#dialog;
      if (dialog?.replay?.selection === selection) {
        this.#dialog = { ...dialog, replay: { ...dialog.replay, users } };
        this.host.requestUpdate();
      }
    }
    catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!selection) this.#setMessage(message);
      else if (this.#dialog?.replay?.selection === selection) {
        this.#error = `Could not load users. Reopen Replay to try again. ${message}`;
        this.host.requestUpdate();
      }
    }
  }

  view(): ComposerDialogView | undefined {
    const dialog = this.#dialog;
    const selection = this.host.selection;
    if (!dialog || !selection) return;
    const { replay } = dialog;
    const users = replay && replay.selection.scenario !== selection.scenario
      ? replay.users
      : this.host.users;

    return {
      apiBase: this.#apiBase,
      ready: this.host.ready,
      draft: replay?.draft ?? this.#draft,
      replay: replay?.selection,
      identity: replay?.selection.identity ?? selection.identity,
      users,
      usersFailed: !users && !!this.#error,
      error: this.#error,
      cancel: () => this.close(),
      send: (identity, headers) => this.#submit(identity, headers),
      updateDraft: (draft) => {
        if (this.#dialog?.replay)
          this.#dialog = { ...this.#dialog, replay: { ...this.#dialog.replay, draft } };
        else this.#draft = draft;
        this.host.requestUpdate();
      },
    };
  }
}
