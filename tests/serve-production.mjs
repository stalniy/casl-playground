import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';

const dist = resolve('dist');
const types = { '.js': 'text/javascript', '.html': 'text/html', '.wasm': 'application/wasm' };
const fixture = `<!doctype html><title>Documentation host</title>
  <main>Documentation host</main>`;
const worker = `
  import { createPlaygroundFetchHandler } from '/worker-integration.js';
  const playground = createPlaygroundFetchHandler(self, { apiBase: '/host/api' });
  self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
  self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
  self.addEventListener('fetch', event => {
    if (playground(event)) return;
    if (new URL(event.request.url).pathname === '/host/host-owned') {
      event.respondWith(new Response('host worker response'));
    }
  });
`;

let probeRequests = 0;
createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  if (path === '/probe-count') return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ requests: probeRequests }));
  if (path.startsWith('/blocked-probe')) { probeRequests++; return res.writeHead(200).end('globalThis.loaded = true'); }
  if (path === '/host/' || path === '/host/outside') return res.writeHead(200, { 'content-type': 'text/html' }).end(fixture);
  if (path === '/host/host-sw.js') return res.writeHead(200, { 'content-type': 'text/javascript' }).end(worker);
  const relative = path.startsWith('/nested/') ? path.slice('/nested'.length) : path;
  const file = resolve(dist, `.${relative === '/' ? '/index.html' : relative}`);
  if (!file.startsWith(`${dist}${sep}`)) return res.writeHead(404).end('Not found');
  try {
    const data = await readFile(file);
    return res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(data);
  } catch {
    return res.writeHead(404).end('Not found');
  }
}).listen(Number(process.env.CASL_E2E_PORT ?? 4173), '127.0.0.1');
