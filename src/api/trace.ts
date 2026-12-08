import type { SqlValue } from 'sql.js';
import type { Identity, ScenarioId } from '../app/domain';
import type { inspectAbility } from '../auth/enforcement';

export type AbilityDecision = ReturnType<typeof inspectAbility>;
export type AbilityCheck = Omit<AbilityDecision, 'action' | 'subject' | 'call'> & {
  action: string;
  subject: string;
  call: { action: string; type: string; attributes?: Record<string, unknown> };
  stage: 'type' | 'object';
  resourceState?: 'Current record' | 'Proposed record' | 'Related record';
};

export interface PredicateTrace {
  stage: 'sql-filter';
  scenario: ScenarioId | 'use-cases';
  action: string;
  subject: string;
  relevantRules: unknown[];
  predicate: string;
  params: SqlValue[];
}

export type AuthorizationTrace = AbilityCheck | PredicateTrace;

export interface SqlTrace {
  sql: string;
  params: SqlValue[];
  rows?: number;
  sample?: unknown[];
  affected?: number;
  error?: string;
}

export type ExecutionStep =
  | { kind: 'sql'; statement: SqlTrace }
  | { kind: 'identity'; requested: string; user: Identity | null }
  | { kind: 'check'; decision: AbilityCheck }
  | { kind: 'predicate'; filter: PredicateTrace }
  | { kind: 'response'; status: number };

export interface ExecutionTrace {
  steps: ExecutionStep[];
  authorization: AuthorizationTrace[];
  sql: SqlTrace[];
}
