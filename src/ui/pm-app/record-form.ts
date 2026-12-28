import type { Column, EmbeddedEntitySaveInstruction, EntityTypeMetadata, ForeignKey, SaveEntityInstruction, Row, Value } from "../../app/domain";
import { recordKey } from "../../utils";
import { embeddedRows, managedFields } from "./references";

export type FormNode = {
  id: number;
  entity: EntityTypeMetadata;
  row?: Row;
  bound?: ForeignKey;
  parent?: FormNode;
  removed?: boolean;
  sections: { field: string; child: EntityTypeMetadata; fk: ForeignKey; nodes: FormNode[] }[];
};
export const fieldName = (node: FormNode, field: string) => node.bound ? `${node.id}:${field}` : field;

export function inputValue(column: Column, row?: Row) {
  const value = row?.[column.name];
  if (value == null) return "";
  if (column.type.endsWith("[]") || /^jsonb?$/.test(column.type)) return JSON.stringify(value);
  return String(value);
}

export class RecordForm {
  readonly root: FormNode;
  #nextId = 0;

  constructor(
    private readonly entities: EntityTypeMetadata[],
    entity: EntityTypeMetadata,
    row?: Row,
  ) {
    this.root = this.#node(entity, row);
  }

  add(parent: FormNode, section: FormNode["sections"][number]) {
    const path: string[] = [];
    for (let node: FormNode | undefined = parent; node; node = node.parent)
      path.push(node.entity.table);
    const child = this.#node(section.child, undefined, path, section.fk, parent);
    section.nodes.push(child);
    return child;
  }

  draft(data: FormData) {
    return this.#serialize(this.root, data);
  }

  #node(
    entity: EntityTypeMetadata,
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
          ? embeddedRows(row, embedding.field).filter(candidate =>
              fk.columns.every((column, i) => {
                const childValue = candidate[column];
                const parentValue = row[fk.targetColumns[i] || entity.key[i]];
                return childValue !== null && parentValue !== null
                  && (childValue === undefined || parentValue === undefined
                    || childValue === parentValue);
              }))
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

  #serialize(node: FormNode, data: FormData): SaveEntityInstruction {
    const { entity, row } = node;
    const values: Row = {};
    const managed = managedFields(entity, node.bound);
    for (const column of entity.columns) {
      if (managed.has(column.name)) continue;
      const name = fieldName(node, column.name);
      if (!data.has(name)) continue;
      const raw = String(data.get(name));
      if (row && raw === inputValue(column, row)) continue;
      if (!raw && column.defaultValue !== null && !row) continue;
      if (!raw && !column.notNull) values[column.name] = null;
      else if (column.type.endsWith("[]") && raw.startsWith("[")) {
        try {
          values[column.name] = JSON.parse(raw);
        }
        catch {
          values[column.name] = raw;
        }
      }
      else if (raw && /^(smallint|integer|bigint|numeric|decimal|real|double precision|float)/i
        .test(column.type) && !column.type.endsWith("[]")) {
        const number = Number(raw);
        values[column.name] = Number.isFinite(number) && raw.trim() ? number : raw;
      }
      else values[column.name] = raw;
    }
    for (const fk of entity.foreignKeys) {
      const name = fieldName(node, `fk:${fk.id}`);
      if (!data.has(name)) continue;
      const raw = String(data.get(name));
      if (raw === "__preserve") continue;
      const selected = raw
        ? JSON.parse(raw) as Value[]
        : fk.columns.map(() => null);
      fk.columns.forEach((column, i) => {
        if (!managed.has(column)) values[column] = selected[i];
      });
    }
    const changed = Object.fromEntries(Object.entries(values)
      .filter(([field, value]) => !row || row[field] !== value));
    const fields = {
      ...(Object.keys(changed).length ? { data: changed } : {}),
      children: node.sections.map(section => ({
        field: section.field,
        foreignKey: section.fk.id,
        operations: section.nodes.filter(child => !child.removed || child.row)
          .map((child): EmbeddedEntitySaveInstruction => child.removed
            ? { action: "delete", key: recordKey(child.entity, child.row!) as Row }
            : this.#serialize(child, data))
          .filter(op => op.action !== "update" || op.data || op.children?.some(section => section.operations.length)),
      })).filter(section => section.operations.length),
    };
    return row
      ? { action: "update", key: recordKey(entity, row) as Row, ...fields }
      : { action: "create", ...fields };
  }
}
