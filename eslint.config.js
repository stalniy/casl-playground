import js from '@eslint/js';
import { defineConfig } from "eslint/config";
import html from '@html-eslint/eslint-plugin';
import stylistic from '@stylistic/eslint-plugin';
import ts from 'typescript-eslint';
import { importX } from "eslint-plugin-import-x";
import lit from "eslint-plugin-lit";
import noComments from "eslint-plugin-no-comments";
import wc from "eslint-plugin-wc";
import cssFormat from "./eslint-rules/css-format.js";
import htmlTemplateNewline from "./eslint-rules/html-template-newline.js";

const htmlAttributeLayout = ['error', {
  maxLen: 100,
  // The width alone decides when attributes expand; the rule otherwise defaults to two.
  ifAttrsMoreThan: Number.MAX_SAFE_INTEGER,
}];

export default defineConfig(
  { ignores: ['dist', 'test-results', 'playwright-report', '.agents', "node_modules", "coverage"] },
  {
    files: ['**/*.{js,mjs,cjs,ts}'],
    plugins: { 'import-x': importX },
    settings: {
      "import-x/resolver": {
        node: {
          extensions: [".mjs", ".js", ".cjs", ".ts", ".d.ts", ".json"],
        },
      },
    },
    rules: {
      'import-x/extensions': ['error', 'ignorePackages', { checkTypeImports: true, fix: true }],
    },
  },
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
      'no-comments': noComments,
      '@stylistic': stylistic,
    },
    settings: {
      "import-x/parsers": {
        "@typescript-eslint/parser": [".ts", ".tsx", ".d.ts"],
      },
      "import-x/extensions": [".js", ".mjs", ".jsx", ".ts", ".tsx", ".d.ts"],
      "import-x/ignore": ["node_modules/@electric-sql/"],
      "import-x/external-module-folders": ["node_modules", "node_modules/@types"],
    },
    rules: {
      "no-comments/disallowComments": ["error", {
        allow: ["eslint", "TODO", "FIXME"],
      }],
      "@stylistic/brace-style": ["error", "stroustrup", { allowSingleLine: false }],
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
    ignores: ['src/api/**', 'src/ui/**'],
    rules: {
      'import-x/no-restricted-paths': ['error', {
        basePath: import.meta.dirname,
        zones: [
          {
            target: './src',
            from: './src/api',
            except: ['./index.ts'],
            message: 'Import from src/api/index.ts instead.',
          },
          {
            target: './src',
            from: './src/ui',
            message: 'UI modules may only be imported within src/ui.',
          },
        ],
      }],
    },
  },
  {
    files: ['src/api/**/*.ts', 'src/ui/**/*.ts'],
    rules: {
      'import-x/no-restricted-paths': ['error', {
        basePath: import.meta.dirname,
        zones: [
          {
            target: './src/api',
            from: '.',
            except: ['./src/api', './src/app', './src/utils.ts', './node_modules'],
            message: 'API modules may only import from src/api, src/app, or src/utils.ts.',
          },
          {
            target: './src/ui',
            from: '.',
            except: ['./src/ui', './src/app', './src/utils.ts', './src/api/index.ts', './node_modules'],
            message: 'UI modules may only import from src/ui, src/app, src/utils.ts, or src/api/index.ts.',
          },
        ],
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
  {
    files: ['src/ui/**/*.ts'],
    extends: [
      lit.configs['flat/recommended'],
      wc.configs['flat/best-practice'],
    ],
    plugins: {
      local: { rules: { "css-format": cssFormat, "html-template-newline": htmlTemplateNewline } },
      html,
    },
    rules: {
      'local/css-format': 'error',
      'local/html-template-newline': 'error',
      'html/attrs-newline': htmlAttributeLayout,
      'html/indent': ['error', 2],
      'lit/prefer-nothing': 'error',
      'lit/lifecycle-super': 'error',
      'lit/no-property-change-update': 'error',
      'lit/no-template-arrow': 'error',
      'lit/no-template-bind': 'error',
      'lit/no-template-map': 'error',
      'lit/prefer-static-styles': 'error',
      'lit/value-after-constraints': 'error',
    }
  }
);
