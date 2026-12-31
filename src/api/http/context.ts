import type { Context, Hono } from "hono";
import type { ExecutionTrace } from "../app/trace.ts";
import type { Scenario } from "../../app/domain.ts";

export interface Environment {
  Bindings: {
    trace: ExecutionTrace;
  };
  Variables: {
    session: string;
    scenario: Scenario;
    identity: string;
  };
}

export type Api = Hono<Environment>;
export type ApiContext<P extends string = string> = Context<Environment, P>;
