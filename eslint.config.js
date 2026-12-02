import js from '@eslint/js';
import ts from 'typescript-eslint';

export default ts.config(
  { ignores: ['dist', 'test-results', 'playwright-report'] },
  { files: ['**/*.ts'], extends: [js.configs.recommended, ...ts.configs.recommended] },
);
