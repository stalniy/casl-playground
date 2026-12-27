import { html } from "lit";

type Language = "typescript" | "json" | "sql";
const keywords = new Set(
  "export function const let return if else new import from type interface extends as true false null undefined SELECT FROM WHERE AND OR NOT EXISTS IN IS DISTINCT BETWEEN GROUP BY ORDER HAVING LIMIT OFFSET INSERT UPDATE DELETE SET VALUES JOIN ON WITH".split(
    " ",
  ),
);
const token = new RegExp(
  [
    /\/\/[^\n]*/.source,
    /\/\*[\s\S]*?\*\//.source,
    /--[^\n]*/.source,
    /'(?:\\.|[^'\\])*'?/.source,
    /"(?:\\.|[^"\\])*"?/.source,
    /`(?:\\.|[^`\\])*`?/.source,
    /\b\d+(?:\.\d+)?\b/.source,
    /\b[A-Za-z_$][\w$]*\b/.source,
    /[{}()[\].,;:+*/=<>!?-]/.source,
  ].join("|"),
  "g",
);

export function highlighted(code: string, language: Language) {
  const parts: unknown[] = [];
  let end = 0;
  for (const match of code.matchAll(token)) {
    const value = match[0];
    const start = match.index;
    if (start > end) parts.push(code.slice(end, start));
    let kind = "";
    if (/^(?:\/\/|\/\*|--)/.test(value)) kind = "comment";
    else if (/^['"`]/.test(value))
      kind
        = language === "json" && /^\s*:/.test(code.slice(start + value.length))
          ? "property"
          : "string";
    else if (/^\d/.test(value) || /^(?:true|false|null)$/.test(value)) kind = "literal";
    else if (keywords.has(language === "sql" ? value.toUpperCase() : value)) kind = "keyword";
    else if (language === "typescript" && /^[A-Z]/.test(value)) kind = "type";
    else if (/^[{}()[\].,;:+*/=<>!?-]$/.test(value)) kind = "punctuation";
    parts.push(kind ? html`<span class=${`token-${kind}`}>${value}</span>` : value);
    end = start + value.length;
  }
  parts.push(code.slice(end));
  return parts;
}
