import type { ExecutionTrace } from "../api/index.ts";

export const persistenceHeader = "x-playground-persistence";
export const traceMessage = "casl-playground:trace";
export const protocolVersion = 4;
export const defaultApiBase = "/api/casl-playground";

export function normalizeApiBase(value: string) {
  const base = value.replace(/\/+$/, "");
  if (!/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+$/.test(base)) {
    throw new Error("The playground API base must be an absolute same-origin path such as /api/casl-playground.");
  }
  return base;
}

export interface HttpTrace extends ExecutionTrace {
  id: string;
  session: string;
  scenario: string;
  identity: string;
  method: string;
  url: string;
  duration: number;
  status: number;
  request: { headers: Record<string, string>; body: string | null };
  response: { headers: Record<string, string>; body: string | null };
}
