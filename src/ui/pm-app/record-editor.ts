import type { EntitySchema, EntityTypeMetadata, Row } from "../../app/domain.ts";
import type { RequestDraft } from "../services/client.ts";
import type { ListRecords } from "./entity-records.ts";
import { RecordForm, type FormNode } from "./record-form.ts";
import { loadFormRecords } from "./references.ts";
import { routeKey } from "./record-route.ts";

export type Mutation = { entity: EntityTypeMetadata; row?: Row; remove?: boolean };

interface EditorSource extends EntitySchema {
  listRecords: ListRecords;
  request: (draft: RequestDraft, operation: string) => Promise<void>;
}

export class RecordEditor {
  mutation?: Mutation;
  error = "";
  saving = false;
  loading = false;
  records?: Record<string, Row[]>;
  #form?: RecordForm;
  #load?: AbortController;

  constructor(private readonly update: () => void) {}

  get root() {
    return this.#form?.root;
  }

  open(source: EditorSource, mutation: Mutation) {
    this.close();
    this.mutation = mutation;
    if (!mutation.remove) {
      this.#form = new RecordForm(source.entities, mutation.entity, mutation.row);
      void this.#loadForm(source, mutation);
    }
    this.update();
  }

  close() {
    this.#load?.abort();
    this.mutation = undefined;
    this.#form = undefined;
    this.records = undefined;
    this.error = "";
    this.saving = false;
    this.loading = false;
    this.update();
  }

  async #loadForm(source: EditorSource, { entity, row }: Mutation) {
    const controller = new AbortController();
    this.#load = controller;
    this.loading = true;
    try {
      const records = await loadFormRecords(source, entity, row, (target, filters) =>
        source.listRecords(target, filters, controller.signal));
      if (!controller.signal.aborted) this.records = records;
    }
    catch (error) {
      if (!controller.signal.aborted)
        this.error = error instanceof Error ? error.message : String(error);
    }
    finally {
      if (!controller.signal.aborted) {
        this.loading = false;
        this.update();
      }
    }
  }

  add(parent: FormNode, section: FormNode["sections"][number]) {
    const child = this.#form!.add(parent, section);
    this.update();
    return child;
  }

  setRemoved(child: FormNode, removed: boolean) {
    child.removed = removed;
    this.update();
  }

  async submit(source: EditorSource, data: FormData) {
    const mutation = this.mutation;
    if (!mutation || this.saving || (!mutation.remove && !this.records)) return;
    const { entity, row, remove } = mutation;
    this.saving = true;
    this.error = "";
    this.update();
    try {
      if (remove) {
        await source.request(
          { method: "DELETE", path: `/entities/${entity.table}/${routeKey(entity, row!)}` },
          `delete-${entity.name}`,
        );
      }
      else {
        await source.request({
          method: "PUT",
          path: `/entities/${entity.table}`,
          body: JSON.stringify(this.#form!.draft(data)),
        }, `save-${entity.name}`);
      }
      if (this.mutation === mutation) this.close();
    }
    catch (error) {
      if (this.mutation === mutation)
        this.error = error instanceof Error ? error.message : String(error);
    }
    finally {
      if (this.mutation === mutation) {
        this.saving = false;
        this.update();
      }
    }
  }
}
