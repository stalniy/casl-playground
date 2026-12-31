import { readResponse, type RequestDraft } from "../services/client.ts";
import { json } from "../shared/json.ts";
import type { SchemaSeedsView } from "./schema-seeds.ts";
import type { Theme } from "./chrome.ts";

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
  applied: (response: Response) => Promise<void>;
  update: () => void;
  observe?: (outcome: "success" | "error") => void;
}

export class SchemaDrafts {
  readonly #drafts = new Map<string, Draft>();

  constructor(private readonly host: Host) {}

  load(scope: string, entitySchema: { sql: string; readonlySql: string; seeds: string }) {
    const draft = this.#drafts.get(scope);
    if (draft) draft.readonlySql = entitySchema.readonlySql;
    else this.#drafts.set(scope, {
      sql: entitySchema.sql,
      readonlySql: entitySchema.readonlySql,
      seeds: json(JSON.parse(entitySchema.seeds)),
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
      draft.status = "";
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
    const { sql, seeds: seedSource } = draft;
    if (!apply && seedSource.trim() && !/^\{\s*\}$/.test(seedSource.trim())
      && !window.confirm("Replace the current seed draft with sample records generated from the SQL draft?")) return;
    draft.busy = true;
    draft.error = "";
    draft.status = "";
    this.host.update();
    let saved = false;
    try {
      if (!apply) {
        const response = await this.host.request(
          { method: "POST", path: "/entity-schema/generate-seeds", body: json({ sql }) },
          "generate-seeds",
        );
        const generated = await readResponse(response);
        if (draft.sql !== sql || draft.seeds !== seedSource) {
          draft.status = "Draft changed during generation. Generate again to use the latest SQL and seeds.";
          return;
        }
        draft.seeds = json(generated);
        draft.status = "Sample seeds generated. Review and apply to activate.";
        return;
      }
      const seeds = parseSeeds(seedSource);
      const body = json({ sql, seeds });
      const validation = await this.host.request(
        { method: "POST", path: "/entity-schema/validate", body },
        "validate-entity-schema",
      );
      const validated = await readResponse<{ entities?: { table: string }[] }>(validation);
      const unseeded = validated.entities?.map(entity => entity.table)
        .filter(table => !Object.hasOwn(seeds, table) || !seeds[table].length) ?? [];
      const confirmation = "Replace the shared schema and records for all scenarios in this session "
        + "with the current SQL and seeds?";
      const seedNote = unseeded.length ? `\n\nNo seed records supplied for: ${unseeded.join(", ")}.` : "";
      if (!current() || !window.confirm(confirmation + seedNote)) return;
      const response = await this.host.request(
        { method: "PUT", path: "/entity-schema", body },
        "apply-entity-schema",
      );
      await readResponse(response);
      saved = true;
      this.host.observe?.("success");
      if (!current()) return;
      await this.host.applied(response);
      draft.status = "Schema and seeds applied.";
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

function parseSeeds(source: string): Record<string, unknown[]> {
  let seeds: unknown;
  try {
    seeds = JSON.parse(source);
  }
  catch (error) {
    throw new Error(`Invalid seeds JSON: ${(error as SyntaxError).message}`, { cause: error });
  }
  if (!seeds || typeof seeds !== "object" || Array.isArray(seeds))
    throw new Error("Seeds must be JSON collections by table.");
  for (const [table, records] of Object.entries(seeds)) {
    if (!Array.isArray(records))
      throw new Error(`Seed collection "${table}" must be an array of records.`);
    const invalid = records.findIndex(record => !record || typeof record !== "object" || Array.isArray(record));
    if (invalid !== -1)
      throw new Error(`Record ${invalid + 1} in seed collection "${table}" must be an object.`);
  }
  return seeds as Record<string, unknown[]>;
}
