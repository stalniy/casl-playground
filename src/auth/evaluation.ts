import type { AnyAbility } from "@casl/ability";
import type { Identity, ScenarioId } from "../app/domain";

export const maxAbilitySourceLength = 12_000;
export const evaluationDeadline = 2000;
export type EvaluateAbility = (
  source: string,
  scenario: ScenarioId,
  user: Identity,
  cacheKey?: string,
) => Promise<AnyAbility>;
export type EvaluationCode = "invalid_source" | "invalid_rules" | "evaluation_timeout" | "worker_unavailable";

export class EvaluationError extends Error {
  constructor(readonly code: EvaluationCode, message: string) {
    super(message);
  }

  get status() {
    return this.code === "evaluation_timeout" ? 504 : this.code === "worker_unavailable" ? 503 : 400;
  }

  static from(error: unknown) {
    if (error instanceof EvaluationError) return error;
    let message = error instanceof Error ? error.message : String(error);
    const location = error instanceof Error ? error.stack?.match(/<anonymous>:(\d+):(\d+)/) : null;
    if (location)
      message += ` (compiled policy ${Math.max(1, Number(location[1]) - 3)}:${location[2]})`;
    return new EvaluationError(message.startsWith("Invalid rules:") ? "invalid_rules" : "invalid_source", message);
  }
}

export const unavailableEvaluator: EvaluateAbility = async () => {
  throw new EvaluationError("worker_unavailable", "The requesting page cannot execute ability policies.");
};
