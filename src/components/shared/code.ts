import { html } from 'lit';
import { parser as javascript } from '@lezer/javascript';
import { parser as json } from '@lezer/json';
import { SQLite } from '@codemirror/lang-sql';
import { highlightTree, tagHighlighter, tags } from '@lezer/highlight';

const codeHighlight = tagHighlighter([
  { tag: [tags.keyword, tags.modifier, tags.operatorKeyword], class: 'token-keyword' },
  { tag: [tags.string, tags.special(tags.string), tags.regexp], class: 'token-string' },
  { tag: [tags.bool, tags.null, tags.number, tags.atom], class: 'token-literal' },
  { tag: [tags.comment], class: 'token-comment' },
  { tag: [tags.typeName, tags.className, tags.namespace], class: 'token-type' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.propertyName], class: 'token-property' },
  { tag: [tags.operator, tags.punctuation], class: 'token-punctuation' },
]);

const languages = { typescript: javascript.configure({ dialect: 'ts' }), json, sql: SQLite.language.parser };

export function highlighted(code: string, language: keyof typeof languages) {
  let end = 0;
  const parts: unknown[] = [];
  highlightTree(languages[language].parse(code), codeHighlight, (from, to, classes) => {
    if (from > end) parts.push(code.slice(end, from));
    parts.push(html`<span class=${classes}>${code.slice(from, to)}</span>`);
    end = to;
  });
  parts.push(code.slice(end));
  return parts;
}
