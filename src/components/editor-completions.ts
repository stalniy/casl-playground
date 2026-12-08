import { languages, type Uri } from 'monaco-editor/editor';
import { parser } from '@lezer/javascript';
import { useCaseIdentities } from '../app/use-case/types';
import { identityFields } from './editor-language';

const typescript = parser.configure({ dialect: 'ts' });

export function playgroundCompletions(uri: Uri) {
  return languages.registerCompletionItemProvider(
    { language: 'typescript', pattern: uri.path },
    {
      triggerCharacters: ['.', '"', "'"],
      provideCompletionItems(model, position) {
        const word = model.getWordUntilPosition(position);
        const line = model.getLineContent(position.lineNumber);
        const prefix = line.slice(0, word.startColumn - 1);
        const range = {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn: word.startColumn,
          endColumn: word.endColumn,
        };
        const source = model.getValue();
        const offset = model.getOffsetAt(position);
        const node = typescript.parse(source).resolveInner(offset, -1);
        if (node.name === 'LineComment' || node.name === 'BlockComment') return;
        const property = (label: string, detail: string) => ({
          label, detail, kind: languages.CompletionItemKind.Property, insertText: label, range,
        });

        // Saved policies can omit the annotation on rulesFor's injected user parameter.
        if (!/\brulesFor\s*\(\s*user\s*\)/.test(source)) return;
        if (/\buser\.$/.test(prefix) && node.name !== 'String') {
          return { suggestions: Object.entries(identityFields).map(([field, type]) => property(field, type)) };
        }
        const comparison = prefix.match(/\buser\.(id|name|role|tenantId)\s*!?={2,3}\s*['"]$/);
        const field = comparison?.[1] as keyof typeof identityFields | undefined;
        if (!field) return;
        return { suggestions: [...new Set(useCaseIdentities.map(user => user[field]))].map(label => ({
          label, kind: languages.CompletionItemKind.Value, insertText: label, range,
        })) };
      },
    },
  );
}
