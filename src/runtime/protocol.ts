export const traceMessage = 'casl-playground:trace';
export const protocolVersion = 3;
export const defaultApiBase = '/api/casl-playground';

export function normalizeApiBase(value: string) {
  const base = value.replace(/\/+$/, '');
  if (!/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+$/.test(base)) {
    throw new Error('The playground API base must be an absolute same-origin path such as /api/casl-playground.');
  }
  return base;
}
