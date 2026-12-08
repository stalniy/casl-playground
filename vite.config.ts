import { defineConfig, type Plugin } from 'vite';
import { resolve } from 'node:path';
import { nodePolyfills } from 'vite-plugin-node-polyfills';
import { editorTypes } from './build/editor-types.ts';

// Keep the browser's Sequelize and Knex builds on their SQLite dialects.
const browserOrms: Plugin = {
  name: 'playground-browser-orms',
  transform(source, id) {
    if (id.endsWith('/knex/lib/dialects/index.js')) {
      return source.replace(/^ {2}(?!sqlite3:).*?=> require\('\.[^']+'\),\n/gm, '');
    }
    if (id.endsWith('/knex/lib/dialects/sqlite3/index.js')) {
      return source.replace("return require('sqlite3');", "throw new Error('Use the playground sql.js connection.');");
    }
    if (id.endsWith('/sequelize/lib/data-types.js')) {
      return source.replace(/^dialectMap\.(?!sqlite\b).*?;\n/gm, '');
    }
    if (id.endsWith('/sequelize/lib/sequelize.js')) {
      return source.replace(/Dialect = require\("\.\/dialects\/(?!sqlite")[^"]+"\);/g, 'Dialect = undefined;');
    }
  },
};

// Monaco's document listener sees the shadow host as the target of an editor mouse move.
const monacoShadowHover: Plugin = {
  name: 'monaco-shadow-hover',
  transform(source, id) {
    if (id.endsWith('/monaco-editor/esm/vs/editor/browser/controller/mouseHandler.js')) {
      return source.replace('if (!this.viewHelper.viewDomNode.contains(e.target))',
        'if (!e.composedPath().includes(this.viewHelper.viewDomNode))');
    }
  },
};

export default defineConfig({
  base: './',
  plugins: [browserOrms, monacoShadowHover, editorTypes(), nodePolyfills({ exclude: ['module'] })],
  optimizeDeps: {
    include: ['monaco-editor/languages/features/typescript/ts.worker.js'],
    rolldownOptions: { plugins: [browserOrms, monacoShadowHover] },
  },
  server: { headers: { 'Service-Worker-Allowed': '/' } },
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
    rollupOptions: {
      input: {
        index: resolve('index.html'),
        embed: resolve('embed.html'),
        'casl-playground': resolve('src/components/casl-playground.ts'),
        'casl-worker': resolve('src/runtime/worker.ts'),
        'worker-integration': resolve('src/runtime/worker-integration.ts'),
      },
      output: { entryFileNames: '[name].js' },
    },
  },
});
