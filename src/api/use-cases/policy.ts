import { createMongoAbility, subject, type MongoAbility, type RawRuleOf } from '@casl/ability';
import { rulesToAST } from '@casl/ability/extra';
import { CompoundCondition, Condition, FieldCondition } from '@ucast/core';
import { allInterpreters, createSqlInterpreter, sqlite } from '@ucast/sql';
import type { SqlValue } from 'sql.js';
import type { AbilityCheck, ExecutionTrace, PredicateTrace } from '../trace';
import { quote } from './sqlite';
import { z } from 'zod';
import { compileUseCaseAbility, renamePolicyIdentityComparisons } from '../../auth/edited-ability';
import { codeForRules, defaultPolicy } from '../../app/use-case/policy';
import type { Identity } from '../../app/domain';
import { useCaseIdentities, type CrudAction, type Model, type RecordData } from '../../app/use-case/types';

const actions = ['read', 'create', 'update', 'delete', 'manage'] as const;
const policyRule = z.strictObject({
  action: z.union([z.enum(actions), z.array(z.enum(actions)).min(1)]),
  subject: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]),
  inverted: z.boolean().optional(),
  conditions: z.record(z.string(), z.unknown()).optional(),
  reason: z.string().optional(),
});

const legacyPolicy = z.strictObject({ editor: z.array(policyRule), reader: z.array(policyRule) });
const legacyIds = new Map([['editor', 'alice'], ['reader', 'maya']]);
const toSql = createSqlInterpreter({ ...allInterpreters });

export function policySource(source: string, models?: Model[]) {
  const json = source.trimStart().startsWith('{');
  if (!json && !/['"](?:editor|reader)['"]/.test(source)) return source;

  let legacyCode = source;
  if (json) {
    try {
      legacyCode = codeForRules(legacyPolicy.parse(JSON.parse(source)));
    } catch (error) {
      throw new Error(`Invalid legacy policy. ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
  }
  // An untouched starter policy should open with the current set of starter grants.
  if (models && legacyCode === codeForRules({
    editor: models.map(model => ({ action: model.operations, subject: model.name })),
    reader: models.map(model => ({ action: 'read', subject: model.name })),
  })) return defaultPolicy(models);
  return renamePolicyIdentityComparisons(legacyCode, legacyIds);
}

function compile(rules: unknown) {
  return createMongoAbility(rules as RawRuleOf<MongoAbility>[]);
}

function translate(ability: MongoAbility, action: CrudAction, model: Model) {
  const ast = rulesToAST(ability, action, model.name);
  if (!ast) return { sql: '0 = 1', params: [] as SqlValue[] };
  if (ast.operator === 'and' && Array.isArray(ast.value) && !ast.value.length) return { sql: '1 = 1', params: [] as SqlValue[] };
  const [sql, params] = toSql(ast, {
    ...sqlite, alias: model.table, escapeIdentifier: quote,
    metadata: {
      toColumnName(name) {
        const field = model.fields.find(field => field.name === name);
        if (!field) throw new Error(`Unknown policy field ${model.name}.${name}.`);
        return field.column;
      },
    },
  });
  return { sql, params: params.map(value => typeof value === 'boolean' ? Number(value) : value) as SqlValue[] };
}

function validateCreateFields(condition: Condition | null, model: Model, models: Model[]) {
  if (condition instanceof CompoundCondition) {
    for (const child of condition.value) validateCreateFields(child, model, models);
  } else if (condition instanceof FieldCondition) {
    const field = model.fields.find(field => field.name === condition.field);
    const path = condition.field.split('.');
    const jsonField = model.fields.find(field => field.name === path[0] && field.type === 'json');
    const relation = model.relations.find(relation => relation.name === path[0]);
    const related = relation && models.find(model => model.name === relation.target);
    if (!field && !jsonField && !related?.fields.some(field => field.name === path[1] && path.length === 2)) {
      throw new Error(`Unknown policy field ${model.name}.${condition.field}.`);
    }
  }
}

export function validatePolicy(source: string, models: Model[], users: readonly Identity[] = useCaseIdentities) {
  const code = policySource(source, models);
  const build = compileUseCaseAbility(code);
  for (const identity of users) {
    const rules = build(identity).rules;
    for (const [index, rawRule] of rules.entries()) {
      try {
        const parsedRule = policyRule.parse(rawRule);
        const subjects = [parsedRule.subject].flat();
        const actions = [parsedRule.action].flat();
        for (const name of subjects) {
          const targets = name === 'all' ? models : models.filter(model => model.name === name);
          if (!targets.length && name !== 'all') throw new Error(`Unknown model ${name}.`);
          for (const model of targets) {
            for (const action of actions) {
              // Check every rule, including rules that later rules would otherwise mask.
              const ability = compile([{ ...parsedRule, inverted: false, action, subject: model.name }]);
              ability.relevantRuleFor(action, subject(model.name, {}));
              if (action === 'create') {
                validateCreateFields(rulesToAST(ability, action, model.name), model, models);
              } else {
                const { sql, params } = translate(ability, action === 'manage' ? 'read' : action, model);
                if (!sql || params.some(value => value !== null && typeof value === 'object' && !(value instanceof Uint8Array))) {
                  throw new Error('The condition does not translate to SQLite scalar bindings.');
                }
              }
            }
          }
        }
      } catch (error) {
        throw new Error(`${identity.id} rule ${index + 1}. ${error instanceof Error ? error.message : String(error)}`, { cause: error });
      }
    }
  }
  return code;
}

export function check(
  trace: ExecutionTrace, ability: MongoAbility, action: CrudAction, model: Model, attributes?: RecordData,
  resourceState?: AbilityCheck['resourceState'],
) {
  const relevant = ability.relevantRuleFor(action, attributes ? subject(model.name, { ...attributes }) : model.name);
  const decision: AbilityCheck = {
    stage: attributes ? 'object' : 'type', action, subject: model.name,
    allowed: !!relevant && !relevant.inverted,
    resourceState,
    resourceId: attributes && model.key.length ? JSON.stringify(Object.fromEntries(model.key.map(key => [key, attributes[key]]))) : undefined,
    call: { action, type: model.name, attributes },
    matchingRule: relevant?.origin,
    relevantRules: ability.rulesFor(action, model.name).map(rule => rule.origin),
  };
  trace.authorization.push(decision);
  trace.steps.push({ kind: 'check', decision });
  return decision.allowed;
}

export function predicate(trace: ExecutionTrace, ability: MongoAbility, action: CrudAction, model: Model) {
  const translated = translate(ability, action, model);
  const filter: PredicateTrace = {
    stage: 'sql-filter', scenario: 'use-cases', action, subject: model.name,
    relevantRules: ability.rulesFor(action, model.name).map(rule => rule.origin),
    predicate: translated.sql, params: translated.params,
  };
  trace.authorization.push(filter);
  trace.steps.push({ kind: 'predicate', filter });
  return translated;
}
