import type { Context, Hono } from 'hono';
import type { RelationshipMode } from '../app/domain';
import type { ExecutionTrace } from '../inspector/types';
import type { Scenario } from '../scenarios';

export type Environment = {
  Bindings: { trace: ExecutionTrace };
  Variables: {
    session: string;
    scenario: Scenario;
    identity: string;
    mode: RelationshipMode;
  }
};

export type Api = Hono<Environment>;
export type ApiContext = Context<Environment>;
