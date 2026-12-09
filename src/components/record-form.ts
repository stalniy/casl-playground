import { html, nothing, type TemplateResult } from 'lit';
import { ifDefined } from 'lit/directives/if-defined.js';
import type { Field, Model, RecordData, Relation } from '../app/use-case/types';

export type RelationChoices = Record<string, string>;
export type RelationOptions = Record<string, RecordData[]>;

function inputName(prefix: string, field: Field) { return `${prefix}:${field.name}`; }

function fieldInput(field: Field, prefix: string, value: unknown, editing: boolean) {
  const name = inputName(prefix, field);
  const optional = field.nullable || (!editing && field.defaulted);
  const description = field.defaulted && !editing ? 'SQLite default' : 'Null';
  let control;
  if (field.type === 'boolean') {
    control = html`<select name=${name} ?required=${!optional}>
        ${optional ? html`<option
            value=""
            ?selected=${value == null}
          >${description}</option>` : nothing}
        <option
          value="false"
          ?selected=${value !== true && (!optional || value === false)}
        >False</option>
        <option value="true" ?selected=${value === true}>True</option>
      </select>`;
  } else if (['json', 'any', 'blob'].includes(field.type)) {
    control = html`<textarea
        name=${name}
        rows="2"
        .value=${value == null ? '' : JSON.stringify(value)}
        ?required=${!optional}
        spellcheck="false"
        placeholder=${ifDefined(optional ? description : field.type === 'blob' ? '[0, 255]' : undefined)}
      ></textarea>`;
  } else {
    const numeric = field.type === 'integer' || field.type === 'number';
    control = html`<input
        name=${name}
        type=${numeric ? 'number' : 'text'}
        step=${ifDefined(numeric ? field.type === 'integer' ? '1' : 'any' : undefined)}
        .value=${value == null ? '' : String(value)}
        ?required=${!optional}
        placeholder=${ifDefined(optional ? description : undefined)}
      >`;
  }
  return html`<label class="record-field"><span>${field.name}
        <small>${field.type}${optional ? '' : ' · required'}</small></span>${control}</label>`;
}

function formFields(model: Model, prefix: string, row?: RecordData, excluded: string[] = []) {
  return model.fields.filter(field => !field.generated && !excluded.includes(field.name))
    .map(field => fieldInput(field, prefix, row?.[field.name], !!row));
}

function formValues(data: FormData, model: Model, prefix: string, row?: RecordData) {
  const entries = model.fields.flatMap(field => {
    const raw = data.get(inputName(prefix, field));
    if (typeof raw !== 'string') return [];
    let value: unknown;
    if (raw === '') {
      if (!row && field.defaulted) return [];
      value = field.nullable ? null : '';
    } else {
      switch (field.type) {
        case 'integer':
        case 'number': value = Number(raw); break;
        case 'boolean': value = raw === 'true'; break;
        case 'json':
        case 'any':
        case 'blob':
          try { value = JSON.parse(raw); } catch { throw new Error(`${model.name}.${field.name} needs a JSON value.`); }
          break;
        default: value = raw;
      }
    }
    return row && JSON.stringify(row[field.name]) === JSON.stringify(value) ? [] : [[field.name, value]];
  });
  return Object.fromEntries(entries);
}

function optionLabel(model: Model, fields: string[], row: RecordData) {
  const key = fields.map(field => row[field]).join(' · ');
  const name = model.fields.find(field => field.type === 'text' && !fields.includes(field.name));
  return name && row[name.name] ? `${row[name.name]} (${key})` : key;
}

interface FormView {
  model: Model;
  row?: RecordData;
  models: Model[];
  choices: RelationChoices;
  options: RelationOptions;
  change: (key: string, value: string) => void;
  canCreate: (model: Model) => boolean;
}

function relationInput(prefix: string, relation: Relation) { return `${prefix}:relation:${relation.name}`; }

function assignment(row: RecordData | undefined, fields: string[]) {
  return row && fields.every(field => row[field] != null) ? JSON.stringify(fields.map(field => row[field])) : '';
}

function formRelations(view: FormView, model: Model, prefix: string, row?: RecordData, inline = false): TemplateResult[] {
  return model.relations.filter(relation => relation.cardinality !== 'many').map(relation => {
    const target = view.models.find(item => item.name === relation.target)!;
    const label = model.relations.some(link => link !== relation && link.target === relation.target)
      ? `${relation.name} (${target.name})` : target.name;
    const input = relationInput(prefix, relation);
    const current = assignment(row, relation.fields);
    const selected = view.choices[input] ?? current;
    const fields = model.fields.filter(field => relation.fields.includes(field.name));
    const canClear = row ? fields.some(field => field.nullable) : fields.every(field => field.nullable || field.defaulted);
    const records = view.options[target.name];
    const available = records?.filter(record => assignment(record, relation.targetFields));
    const known = available?.some(record => assignment(record, relation.targetFields) === selected);
    return html`<label class="record-field">${label}<select
          name=${input}
          ?required=${!canClear}
          @change=${(event: Event) => view.change(input, (event.target as HTMLSelectElement).value)}
        >
          <option value="" ?selected=${selected === ''} ?disabled=${!canClear}>
            ${!records ? 'Loading records…' : canClear ? 'Leave empty' : available?.length ? 'Select a record' : 'No readable records'}
          </option>
          ${selected && selected !== 'create' && !known ? html`<option
              value=${selected}
              selected
            >${row ? 'Keep current assignment' : 'Selected parent'}</option>` : nothing}
          ${available?.map(record => {
          const key = assignment(record, relation.targetFields);
          return html`<option
              value=${key}
              ?selected=${selected === key}
            >${optionLabel(target, relation.targetFields, record)}</option>`;
        })}
          ${inline && view.canCreate(target) ? html`<option
              value="create"
              ?selected=${selected === 'create'}
            >Create a new ${target.name}</option>` : nothing}
        </select></label>
      ${selected === 'create' ? html`<fieldset class="record-relation"><legend>New ${target.name}</legend>
          ${renderFields(view, target, `related:${relation.name}`)}
        </fieldset>` : nothing}`;
  });
}

function renderFields(view: FormView, model: Model, prefix: string, row?: RecordData, inline = false): TemplateResult {
  return html`<div class="record-fields">
      ${formFields(model, prefix, row, model.relations.filter(relation => relation.cardinality !== 'many').flatMap(relation => relation.fields))}
      ${formRelations(view, model, prefix, row, inline)}
    </div>`;
}

export function recordForm(view: FormView) {
  return renderFields(view, view.model, 'record', view.row, !view.row);
}

function collectValues(view: FormView, data: FormData, model: Model, prefix: string, row?: RecordData) {
  const values = formValues(data, model, prefix, row);
  for (const relation of model.relations.filter(relation => relation.cardinality !== 'many')) {
    const selection = data.get(relationInput(prefix, relation));
    if (typeof selection !== 'string' || selection === 'create' || selection === assignment(row, relation.fields)) continue;
    if (selection === '') {
      for (const name of relation.fields) {
        if (row && model.fields.some(field => field.name === name && field.nullable)) values[name] = null;
      }
    } else {
      const key: unknown[] = JSON.parse(selection);
      relation.fields.forEach((field, index) => { values[field] = key[index]; });
    }
  }
  return values;
}

export function recordValues(view: FormView, data: FormData) {
  const values = collectValues(view, data, view.model, 'record', view.row);
  const inline = view.model.relations.filter(relation => relation.cardinality !== 'many').flatMap(relation => {
    if (data.get(relationInput('record', relation)) !== 'create') return [];
    const target = view.models.find(model => model.name === relation.target)!;
    return [[relation.name, { create: collectValues(view, data, target, `related:${relation.name}`) }]];
  });
  return inline.length ? { ...values, $relations: Object.fromEntries(inline) } : values;
}
