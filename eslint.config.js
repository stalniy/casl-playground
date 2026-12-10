import js from '@eslint/js';
import html from '@html-eslint/eslint-plugin';
import stylistic from '@stylistic/eslint-plugin';
import ts from 'typescript-eslint';

const htmlAttributeLayout = ['error', {
  maxLen: 100,
  // The width alone decides when attributes expand; the rule otherwise defaults to two.
  ifAttrsMoreThan: Number.MAX_SAFE_INTEGER,
}];

export default ts.config(
  { ignores: ['dist', 'test-results', 'playwright-report', '.agents'] },
  {
    files: ['**/*.ts'],
    extends: [js.configs.recommended, ...ts.configs.recommended],
    plugins: { html },
    rules: {
      'html/attrs-newline': htmlAttributeLayout,
      'html/indent': ['error', 2],
    },
  },
  {
    files: ['tests/screenplay/**/*.spec.ts'],
    plugins: { '@stylistic': stylistic },
    rules: {
      '@stylistic/list-style': ['error', {
        overrides: { CallExpression: { singleLine: { maxItems: 3 } } },
      }],
      '@stylistic/indent': ['error', 2],
      '@stylistic/no-trailing-spaces': 'error',
    },
  },
  {
    files: ['**/*.html'],
    plugins: { html },
    language: 'html/html',
    rules: {
      'html/attrs-newline': htmlAttributeLayout,
      'html/indent': ['error', 2],
    },
  },
);
