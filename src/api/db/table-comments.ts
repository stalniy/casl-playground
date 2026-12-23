export const IDENTIFIER_PATTERN = String.raw`(?:"(?:[^"]|"")+"|[A-Za-z_\u0080-\uFFFF][\w$\u0080-\uFFFF]*)`;

export function parseIdentifier(value: string) {
  return value.startsWith("\"")
    ? value.slice(1, -1).replaceAll("\"\"", "\"")
    : value.replace(/[A-Z]/g, letter => letter.toLowerCase());
}

export function declarationMarkers(comment: string, marker: string) {
  const pattern = new RegExp(`"(?:[^"]|"")*"|@${marker}\\b`, "g");
  return [...comment.matchAll(pattern)].filter(match => match[0] === `@${marker}`);
}
