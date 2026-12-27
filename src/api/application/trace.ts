import type { Value, Identity, ScenarioId } from "../../app/domain";
import type { AbilityDecision } from "../../app/inspectAbility";

export type { AbilityDecision };
export type AbilityCheck = AbilityDecision & {
  stage: "type" | "object";
  purpose?: "ui-permission";
};

export interface PredicateTrace {
  stage: "sql-filter";
  scenario: ScenarioId;
  action: string;
  subject: string;
  relevantRules: unknown[];
  predicate: string;
  params: Value[];
}

export type AuthorizationTrace = AbilityCheck | PredicateTrace;

export interface SqlTrace {
  sql: string;
  params: Value[];
  rows?: number;
  sample?: unknown[];
  affected?: number;
  error?: string;
}

export type ExecutionStep =
  | { kind: "sql"; statement: SqlTrace }
  | { kind: "identity"; requested: string; user: Identity | null }
  | { kind: "check"; decision: AbilityCheck }
  | { kind: "predicate"; filter: PredicateTrace }
  | { kind: "response"; status: number };

export interface ExecutionTrace {
  steps: ExecutionStep[];
  authorization: AuthorizationTrace[];
  sql: SqlTrace[];
}
