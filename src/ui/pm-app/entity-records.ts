import type { EntitySchema, EntityTypeMetadata, Row } from "../../app/domain.ts";
import { readResponse, type RequestDraft } from "../services/client.ts";
import { loadTabRecords } from "./references.ts";

export type ListRecords = (
  entity: EntityTypeMetadata,
  filters: URLSearchParams | undefined,
  signal: AbortSignal,
) => Promise<Row[]>;

export function recordList(
  request: (draft: RequestDraft, operation: string, signal: AbortSignal) => Promise<Response>,
): ListRecords {
  return (entity, filters, signal) =>
    request(
      { method: "GET", path: `/entities/${entity.table}${filters ? `?${filters}` : ""}` },
      `list-${entity.name}`,
      signal,
    ).then(readResponse<Row[]>);
}

interface RecordSource extends EntitySchema {
  scope: string;
  blocked: boolean;
  listRecords: ListRecords;
}

interface Host {
  source: () => RecordSource;
  refreshing: () => boolean;
  hasError: () => boolean;
  clearError: () => void;
  update: () => void;
}

export class EntityRecords {
  selected = "";
  loading = false;
  error = "";
  #load?: AbortController;
  #snapshot?: { scope: string; table: string; records: Record<string, Row[]> };

  constructor(private readonly host: Host) {}

  get records(): Record<string, Row[]> {
    const snapshot = this.#snapshot;
    return snapshot?.scope === this.host.source().scope && snapshot.table === this.selected
      ? snapshot.records
      : {};
  }

  cancel() {
    this.#load?.abort();
    this.loading = false;
    this.error = "";
  }

  beginRefresh(preserveRecords: boolean) {
    this.cancel();
    if (!preserveRecords) this.#snapshot = undefined;
    this.host.update();
  }

  async refresh() {
    const source = this.host.source();
    const entity = source.rootEntityTypes.find(item => item.table === this.selected)
      ?? source.rootEntityTypes[0];
    this.selected = entity?.table ?? "";
    if (entity) await this.#loadEntity(source, entity);
    else this.host.update();
  }

  async select(table: string) {
    if (this.host.refreshing()
      || (table === this.selected && !this.error && !this.host.hasError())) {
      return;
    }
    const source = this.host.source();
    const entity = source.rootEntityTypes.find(item => item.table === table);
    if (!entity) return;
    this.selected = table;
    this.#snapshot = undefined;
    this.error = "";
    this.host.clearError();
    try {
      await this.#loadEntity(source, entity);
    }
    catch (error) {
      this.error = error instanceof Error ? error.message : String(error);
      this.host.update();
    }
  }

  async #loadEntity(source: RecordSource, entity: EntityTypeMetadata) {
    this.cancel();
    if (source.blocked) {
      this.#snapshot = undefined;
      this.host.update();
      return;
    }
    const controller = new AbortController();
    this.#load = controller;
    this.loading = true;
    this.host.update();
    const current = () => !controller.signal.aborted
      && source.scope === this.host.source().scope && entity.table === this.selected;
    try {
      const records = await loadTabRecords(source, entity, (target, filters) =>
        source.listRecords(target, filters, controller.signal));
      if (current()) this.#snapshot = { scope: source.scope, table: entity.table, records };
    }
    catch (error) {
      if (current()) {
        this.#snapshot = undefined;
        throw error;
      }
    }
    finally {
      if (!controller.signal.aborted) {
        this.loading = false;
        this.host.update();
      }
    }
  }
}
