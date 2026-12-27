import { readResponse, type RequestDraft } from "../services/client";
import { json } from "../shared/json";
import type { SchemaSeedsView } from "./schema-seeds";
import type { Theme } from "./chrome";

type Draft = {
  sql: string;
  readonlySql: string;
  seeds: string;
  busy: boolean;
  error: string;
  status: string;
};

interface Host {
  scope: () => string;
  request: (draft: RequestDraft, operation: string) => Promise<Response>;
  applied: (response: Response, sessionId: string) => Promise<void>;
  update: () => void;
  observe?: (outcome: "success" | "error") => void;
}

export class SchemaDrafts {
  readonly #drafts = new Map<string, Draft>();

  constructor(private readonly host: Host) {}

  load(scope: string, model: { sql: string; readonlySql: string; seeds: string }) {
    const draft = this.#drafts.get(scope);
    if (draft) draft.readonlySql = model.readonlySql;
    else this.#drafts.set(scope, {
      sql: model.sql,
      readonlySql: model.readonlySql,
      seeds: json(JSON.parse(model.seeds)),
      busy: false,
      error: "",
      status: "",
    });
  }

  reset() {
    this.#drafts.clear();
  }

  view(active: boolean, theme: Theme): SchemaSeedsView {
    const scope = this.host.scope();
    const draft = this.#drafts.get(scope);
    const update = (field: "sql" | "seeds", value: string) => {
      if (!draft) return;
      draft[field] = value;
      draft.error = "";
      this.host.update();
    };
    return {
      active,
      theme,
      sql: draft?.sql ?? "",
      readonlySql: draft?.readonlySql ?? "",
      seeds: draft?.seeds ?? "",
      busy: !draft || draft.busy,
      error: draft?.error ?? "",
      status: draft?.status ?? "",
      updateSql: value => update("sql", value),
      updateSeeds: value => update("seeds", value),
      generate: () => this.#run(scope, false),
      apply: () => this.#run(scope, true),
    };
  }

  async #run(scope: string, apply: boolean) {
    const draft = this.#drafts.get(scope);
    if (!draft || draft.busy || this.host.scope() !== scope) return;
    const current = () => this.host.scope() === scope && this.#drafts.get(scope) === draft;
    draft.busy = true;
    draft.error = "";
    draft.status = "";
    this.host.update();
    let saved = false;
    try {
      const sql = draft.sql;
      if (!apply) {
        const response = await this.host.request(
          { method: "POST", path: "/model/generate-seeds", body: json({ sql }) },
          "generate-seeds",
        );
        draft.seeds = json(await readResponse(response));
        draft.status = "Sample seeds generated. Review and apply to activate.";
        return;
      }
      const seeds: unknown = JSON.parse(draft.seeds);
      if (!seeds || typeof seeds !== "object" || Array.isArray(seeds))
        throw new Error("Seeds must be JSON collections by table.");
      const body = json({ sql, seeds });
      await readResponse(await this.host.request(
        { method: "POST", path: "/model/validate", body },
        "validate-model",
      ));
      if (!current() || !window.confirm(
        "Create a new session with the current SQL and seeds, keeping saved policies?",
      )) return;
      const response = await this.host.request(
        { method: "PUT", path: "/model", body },
        "apply-model",
      );
      const { sessionId } = await readResponse<{ sessionId: string }>(response);
      saved = true;
      this.host.observe?.("success");
      if (!current()) return;
      await this.host.applied(response, sessionId);
      const appliedScope = this.host.scope();
      if (appliedScope !== scope && !this.#drafts.has(appliedScope)) {
        this.load(appliedScope, {
          sql,
          readonlySql: draft.readonlySql,
          seeds: JSON.stringify(seeds),
        });
      }
      const appliedDraft = this.#drafts.get(appliedScope);
      if (appliedDraft) appliedDraft.status = "Schema and seeds applied.";
    }
    catch (error) {
      if (apply && !saved) this.host.observe?.("error");
      draft.error = error instanceof Error ? error.message : String(error);
    }
    finally {
      draft.busy = false;
      this.host.update();
    }
  }
}
