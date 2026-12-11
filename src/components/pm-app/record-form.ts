import type { RecordDraft } from "../../api/services/embedded-save";
import { recordKey, type Entity, type ForeignKey, type Row } from "../../api/db/model";
import { matchesReference } from "./references";

export type FormNode = {
  id: number;
  entity: Entity;
  row?: Row;
  bound?: ForeignKey;
  parent?: FormNode;
  removed?: boolean;
  sections: { field: string; child: Entity; fk: ForeignKey; nodes: FormNode[] }[];
};
export const fieldName = (node: FormNode, field: string) => node.bound ? `${node.id}:${field}` : field;

export class RecordForm {
  readonly root: FormNode;
  #nextId = 0;

  constructor(
    private readonly entities: Entity[],
    private readonly records: Record<string, Row[]>,
    entity: Entity,
    row?: Row,
  ) {
    this.root = this.#node(entity, row);
  }

  add(parent: FormNode, section: FormNode["sections"][number]) {
    const path: string[] = [];
    for (let node: FormNode | undefined = parent; node; node = node.parent)
      path.push(node.entity.table);
    section.nodes.push(this.#node(section.child, undefined, path, section.fk, parent));
  }

  draft(data: FormData) {
    return this.#serialize(this.root, data);
  }

  #node(
    entity: Entity,
    row?: Row,
    path: string[] = [],
    bound?: ForeignKey,
    parent?: FormNode,
  ): FormNode {
    const nextPath = [...path, entity.table];
    const node: FormNode = { id: ++this.#nextId, entity, row, bound, parent, sections: [] };
    for (const embedding of entity.embeddings ?? []) {
      const child = this.entities.find(item => item.table === embedding.table)!;
      if (nextPath.includes(child.table)) continue;
      for (const fk of child.foreignKeys.filter(item => embedding.foreignKeys.includes(item.id))) {
        const records = row
          ? (this.records[child.table] ?? []).filter(candidate =>
              matchesReference(fk, candidate, entity, row))
          : [];
        node.sections.push({
          field: embedding.field,
          child,
          fk,
          nodes: records.map(record => this.#node(child, record, nextPath, fk, node)),
        });
      }
    }
    return node;
  }

  #serialize(node: FormNode, data: FormData): RecordDraft {
    const { entity, row } = node;
    if (node.removed) return { action: "delete", key: recordKey(entity, row!) as Row };
    const values: Row = {};
    for (const column of entity.columns) {
      const name = fieldName(node, column.name);
      if (!data.has(name)) continue;
      const raw = String(data.get(name));
      if (!raw && column.defaultValue !== null && !row) continue;
      if (!raw && !column.notNull) values[column.name] = null;
      else if (/INT|REAL|NUM|DEC/i.test(column.type) && raw) values[column.name] = Number(raw);
      else values[column.name] = raw;
    }
    for (const fk of entity.foreignKeys) {
      const name = fieldName(node, `fk:${fk.id}`);
      if (!data.has(name)) continue;
      const raw = String(data.get(name));
      if (raw === "__preserve") continue;
      const selected = raw
        ? JSON.parse(raw) as (string | number | null)[]
        : fk.columns.map(() => null);
      fk.columns.forEach((column, i) => {
        values[column] = selected[i];
      });
    }
    const changed = Object.fromEntries(Object.entries(values)
      .filter(([field, value]) => !row || row[field] !== value));
    return {
      action: row ? "update" : "create",
      ...(row ? { key: recordKey(entity, row) as Row } : {}),
      ...(Object.keys(changed).length ? { data: changed } : {}),
      children: node.sections.map(section => ({
        field: section.field,
        foreignKey: section.fk.id,
        operations: section.nodes.filter(child => !child.removed || child.row)
          .map(child => this.#serialize(child, data))
          .filter(op => op.action !== "update" || op.data || op.children?.some(section => section.operations.length)),
      })).filter(section => section.operations.length),
    };
  }
}
