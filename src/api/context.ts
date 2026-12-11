import type { EvaluateAbility } from "../auth/evaluation";
import type { Context, Hono } from "hono";
import type { ExecutionTrace } from "./trace";
import type { Scenario } from "../scenarios";

export type Environment = {
  Bindings: { trace: ExecutionTrace; evaluate?: EvaluateAbility };
  Variables: {
    session: string;
    scenario: Scenario;
    identity: string;
  };
};

export type Api = Hono<Environment>;
export type ApiContext = Context<Environment>;
