import type { Context, Hono } from 'hono';
import type { ExecutionTrace } from './trace';

export type Environment = {
  Bindings: { trace: ExecutionTrace };
  Variables: Record<string, never>;
};

export type Api = Hono<Environment>;
export type ApiContext = Context<Environment>;
