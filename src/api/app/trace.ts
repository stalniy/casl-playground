import type { Value, Identity, ScenarioId } from "../../app/domain.ts";
import type { AbilityDecision } from "../../app/inspectAbility.ts";

export type AbilityCheck = AbilityDecision & {
  stage: "type" | "object";
  purpose?: "ui-permission";
};

export type PredicateUse =
  | { clause: "WHERE"; row?: "current" | "proposed" }
  | {
    clause: "SELECT";
    permission: "action" | "allowed" | "allowed-and-default" | "defaultFieldAllowed" | "fields";
  };

export interface PredicateTrace {
  stage: "sql-filter";
  scenario: ScenarioId;
  action: string;
  subject: string;
  use: PredicateUse;
  fields?: string[];
  defaultFieldOnly?: boolean;
  relevantRules: unknown[];
  predicate: string;
  params: Value[];
}

type AuthorizationTrace = AbilityCheck | PredicateTrace;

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
