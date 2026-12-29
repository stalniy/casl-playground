import { readResponse, type RequestDraft } from "../services/client";
import { json } from "../shared/json";
import type { AuthorizationEditorView } from "./authorization";
import type { AbilityDefinition, EntitySchema } from "../../app/domain";

type Presentation = EntitySchema & Pick<
  AuthorizationEditorView,
  "active" | "ready" | "ability" | "scenario" | "theme" | "restore" | "inspect"
>;

interface Host {
  scope: () => string;
  ready: () => boolean;
  canSave: (source: string) => boolean;
  request: (draft: RequestDraft, operation: string) => Promise<Response>;
  applied: (response: Response, restore: boolean) => Promise<void>;
  update: () => void;
}

export class AuthorizationDrafts {
  #policy?: Pick<AbilityDefinition, "source" | "isDefault" | "rulesEvaluationError">;
  #policyContext = "";
  #draftContext = "";
  #draft = "";
  #applied = "";
  #status = "";
  #error = "";
  #operation?: symbol;
  #restoring = false;
  #restoreError = "";

  constructor(private readonly host: Host) {}

  get source() {
    return this.#policyContext === this.host.scope() ? this.#policy?.source ?? null : null;
  }

  get dirty() {
    return !!this.#draftContext && this.#draft !== this.#applied;
  }

  get busy() {
    return !!this.#operation;
  }

  get restoreState() {
    return { busy: this.busy && this.#restoring, error: this.#restoreError };
  }

  load(scope: string, policy: Pick<AbilityDefinition, "source" | "isDefault" | "rulesEvaluationError">) {
    this.#policyContext = scope;
    this.#policy = policy;
    if (this.#draftContext !== scope || !this.dirty) this.#draft = policy.source;
    this.#draftContext = scope;
    this.#applied = policy.source;
  }

  invalidate() {
    this.#policy = undefined;
    this.#status = "";
    this.#error = "";
  }

  cancel() {
    this.#operation = undefined;
    this.host.update();
  }

  view(presentation: Presentation): AuthorizationEditorView {
    const scope = this.host.scope();
    const source = this.source ?? "";
    return {
      ...presentation,
      source,
      restore: () => {
        this.#restoreError = "";
        presentation.restore();
      },
      draft: this.#draftContext === scope ? this.#draft : source,
      isDefault: this.#policyContext !== scope || this.#policy?.isDefault !== false,
      status: this.#status,
      error: this.#error,
      saving: this.busy && !this.#restoring,
      updateDraft: (draft) => {
        if (this.#draftContext !== scope) {
          this.#draftContext = scope;
          this.#applied = source;
        }
        this.#draft = draft;
        this.#error = "";
        this.#status = "";
        this.host.update();
      },
      save: () => this.#save(),
      discard: () => {
        this.#draft = source;
        this.#error = "";
        this.host.update();
      },
    };
  }

  restore() {
    return this.#save(true);
  }

  async #save(restore = false) {
    if (!this.host.ready() || this.busy || this.source === null) return;
    const submittedSource = this.#draft;
    if (!restore && (!this.dirty || !this.host.canSave(submittedSource))) return;
    const token = Symbol();
    this.#operation = token;
    this.#restoring = restore;
    this.#restoreError = "";
    this.#error = "";
    this.#status = "";
    this.host.update();
    try {
      const response = await this.host.request(
        restore
          ? { method: "DELETE", path: "/ability" }
          : { method: "PUT", path: "/ability", body: json({ source: submittedSource }) },
        restore ? "restore-ability" : "save-ability",
      );
      await readResponse(response);
      if (this.#operation !== token) return;
      await this.host.applied(response, restore);
      if (this.#operation !== token) return;
      if (restore || this.#draft === submittedSource) this.#draft = this.#applied;
      this.#status = restore
        ? "Default ability restored."
        : this.#policy?.rulesEvaluationError !== undefined
          ? "Ability source saved."
          : "Ability applied to the UI, API, and PostgreSQL.";
    }
    catch (error) {
      if (this.#operation !== token) return;
      const message = error instanceof Error ? error.message : String(error);
      if (restore) this.#restoreError = message;
      else this.#error = message;
    }
    finally {
      if (this.#operation === token) {
        this.#operation = undefined;
        this.host.update();
      }
    }
  }
}
