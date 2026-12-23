import js from '@eslint/js';
import { defineConfig } from "eslint/config";
import html from '@html-eslint/eslint-plugin';
import stylistic from '@stylistic/eslint-plugin';
import ts from 'typescript-eslint';
import { importX } from "eslint-plugin-import-x";
import noComments from "eslint-plugin-no-comments";
import cssFormat from "./eslint-rules/css-format.js";

const htmlAttributeLayout = ['error', {
  maxLen: 100,
  // The width alone decides when attributes expand; the rule otherwise defaults to two.
  ifAttrsMoreThan: Number.MAX_SAFE_INTEGER,
}];

export default defineConfig(
  { ignores: ['dist', 'test-results', 'playwright-report', '.agents', "node_modules", "coverage"] },
  {
    files: ['**/*.ts'],
    extends: [
      js.configs.recommended,
      ...ts.configs.recommended,
      stylistic.configs.customize({
        indent: 2,
        quotes: "double",
        semi: true,
        jsx: false,

      }),
      importX.flatConfigs.recommended,
    ],
    plugins: {
      html,
      'no-comments': noComments,
      'import-x': importX,
      '@stylistic': stylistic,
      local: { rules: { "css-format": cssFormat } },
    },
    settings: {
      "import-x/parsers": {
        "@typescript-eslint/parser": [".ts", ".tsx", ".d.ts"],
      },
      "import-x/resolver": {
        node: {
          extensions: [".mjs", ".js", ".ts", ".d.ts", ".json"],
        },
      },
      "import-x/extensions": [".js", ".mjs", ".jsx", ".ts", ".tsx", ".d.ts"],
      "import-x/ignore": ["node_modules/@electric-sql/"],
      "import-x/external-module-folders": ["node_modules", "node_modules/@types"],
    },
    rules: {
      'local/css-format': 'error',
      'html/attrs-newline': htmlAttributeLayout,
      'html/indent': ['error', 2],
      "no-comments/disallowComments": ["error", {
        allow: ["eslint", "TODO", "FIXME"],
      }],
      "@stylistic/max-len": ["error", {
        code: 100,
        ignoreComments: true,
        ignoreStrings: true,
        ignoreTemplateLiterals: true,
      }],
    },
  },
  {
    files: ['src/**/*.ts'],
    ignores: ['src/api/**'],
    rules: {
      'import-x/no-restricted-paths': ['error', {
        basePath: import.meta.dirname,
        zones: [{
          target: './src',
          from: './src/api',
          except: ['./index.ts'],
          message: 'Import from src/api/index.ts instead.',
        }],
      }],
    },
  },
  {
    files: ['tests/e2e/**/*.ts'],
    plugins: { '@stylistic': stylistic },
    rules: {
      '@stylistic/list-style': ['error', {
        overrides: { CallExpression: { singleLine: { maxItems: 3 }, multiLine: { minItems: 0 } } },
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
