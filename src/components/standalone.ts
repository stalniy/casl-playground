import type { CaslPlayground } from './casl-playground';
import { aclType } from '../app/use-case/presets';

const element = document.querySelector<CaslPlayground>('casl-playground')!;
const base = new URL('.', location.href);
const worker = import.meta.env.DEV ? '/src/runtime/worker.ts' : new URL('casl-worker.js', base).pathname;
element.setAttribute('worker-url', worker);
element.setAttribute('worker-scope', base.pathname);
element.setAttribute('api-base', `${base.pathname}api/casl-playground`);
const preset = aclType(new URL(location.href).searchParams.get('scenario'));
if (preset) element.setAttribute('scenario', preset);
void import('./casl-playground');
