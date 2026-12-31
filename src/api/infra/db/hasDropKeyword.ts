export function hasDropKeyword(sql: string): boolean {
  const tokens = new RegExp([
    /--[^\r\n]*|\/\*/,
    /"(?:""|[^"])*(?:"|$)|[Ee]?'/,
    /\$(?:[a-zA-Z_\u0080-\uFFFF][a-zA-Z_0-9\u0080-\uFFFF]*)?\$/,
    /[a-zA-Z_\u0080-\uFFFF][a-zA-Z_0-9$\u0080-\uFFFF]*/,
  ].map(pattern => pattern.source).join("|"), "g");
  const blockDelimiters = /\/\*|\*\//g;
  const standardString = /(?:''|[^'])*(?:'|$)/y;
  const escapeString = /(?:''|\\[\s\S]|[^'\\])*(?:'|$)/y;
  const continuation = /[ \t\f\v]*(?:--[^\r\n]*)?[\r\n](?:[ \t\r\n\f\v]|--[^\r\n]*[\r\n])*'/y;

  for (let match = tokens.exec(sql); match; match = tokens.exec(sql)) {
    const [token] = match;
    if (token.toLowerCase() === "drop") return true;

    if (token === "/*") {
      blockDelimiters.lastIndex = tokens.lastIndex;
      let depth = 1;
      while (depth > 0) {
        const delimiter = blockDelimiters.exec(sql);
        if (!delimiter) return false;
        depth += delimiter[0] === "/*" ? 1 : -1;
      }
      tokens.lastIndex = blockDelimiters.lastIndex;
    }
    else if (token.startsWith("$")) {
      const end = sql.indexOf(token, tokens.lastIndex);
      if (end === -1) return false;
      tokens.lastIndex = end + token.length;
    }
    else if (token === "'" || token === "E'" || token === "e'") {
      const string = token.length === 1 ? standardString : escapeString;
      continuation.lastIndex = tokens.lastIndex;
      do {
        string.lastIndex = continuation.lastIndex;
        if (!string.test(sql)) return false;
        tokens.lastIndex = string.lastIndex;
        continuation.lastIndex = string.lastIndex;
      } while (continuation.test(sql));
    }
  }
  return false;
}
