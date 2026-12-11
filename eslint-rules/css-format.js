function formatCSS(text, interpolations, indent, eol) {
  const lines = [];
  let pending = "";
  let depth = 0;
  let parentheses = 0;
  let brackets = 0;
  let valueBraces = 0;

  function flush() {
    const content = pending.trim();
    if (content) lines.push(indent + "  ".repeat(depth + 1) + content);
    pending = "";
  }

  for (let i = 0; i < text.length; i++) {
    const interpolationEnd = interpolations.get(i);
    if (interpolationEnd !== undefined) {
      pending += text.slice(i, interpolationEnd);
      i = interpolationEnd - 1;
      continue;
    }

    const char = text[i];
    if (char === "\\") {
      pending += text.slice(i, i + 2);
      i++;
      continue;
    }
    if (char === '"' || char === "'") {
      const start = i;
      const quote = char;
      while (++i < text.length) {
        const expressionEnd = interpolations.get(i);
        if (expressionEnd !== undefined) i = expressionEnd - 1;
        else if (text[i] === "\\") i++;
        else if (text[i] === quote) break;
      }
      if (i >= text.length) return null;
      pending += text.slice(start, i + 1);
      continue;
    }
    if (char === "/" && text[i + 1] === "*") {
      const start = i;
      i += 2;
      for (; i < text.length; i++) {
        const expressionEnd = interpolations.get(i);
        if (expressionEnd !== undefined) i = expressionEnd - 1;
        else if (text[i] === "*" && text[i + 1] === "/") break;
      }
      if (i >= text.length) return null;
      pending += text.slice(start, i + 2);
      i++;
      continue;
    }

    if (char === "(") parentheses++;
    if (char === ")") parentheses--;
    if (char === "[") brackets++;
    if (char === "]") brackets--;
    if (parentheses < 0 || brackets < 0) return null;
    if (parentheses || brackets) {
      pending += char;
      continue;
    }

    if (char === "{" && (valueBraces || /^\s*--[\w-]+\s*:/.test(
      pending.replace(/\/\*[\s\S]*?\*\//g, ""),
    ))) {
      valueBraces++;
      pending += char;
    } else if (valueBraces) {
      if (char === "}") valueBraces--;
      pending += char;
    } else if (char === "{") {
      pending = pending.trimEnd() + " {";
      flush();
      depth++;
    } else if (char === "}") {
      flush();
      if (--depth < 0) return null;
      pending = "}";
      flush();
    } else if (char === ";") {
      pending += char;
      flush();
    } else if (char === "\n" || char === "\r") {
      flush();
    } else {
      pending += char;
    }
  }

  if (depth || parentheses || brackets || valueBraces) return null;
  flush();
  return lines.length ? eol + lines.join(eol) + eol + indent : "";
}

export default {
  meta: {
    type: "layout",
    docs: { description: "Format CSS tagged templates with one declaration per line" },
    fixable: "whitespace",
    schema: [],
    messages: { format: "Format CSS with one declaration per line and two-space indentation." },
  },
  create(context) {
    const source = context.sourceCode;
    return {
      "TaggedTemplateExpression[tag.type='Identifier'][tag.name='css']"(node) {
        const start = node.quasi.range[0] + 1;
        const end = node.quasi.range[1] - 1;
        const text = source.text.slice(start, end);
        const interpolations = new Map();
        for (let i = 0; i < node.quasi.quasis.length - 1; i++) {
          interpolations.set(
            node.quasi.quasis[i].range[1] - 2 - start,
            node.quasi.quasis[i + 1].range[0] + 1 - start,
          );
        }
        const lineStart = source.text.lastIndexOf("\n", node.range[0] - 1) + 1;
        const indent = source.text.slice(lineStart, node.range[0]).match(/^\s*/)[0];
        const eol = source.text.includes("\r\n") ? "\r\n" : "\n";
        const formatted = formatCSS(text, interpolations, indent, eol);
        if (formatted === null || formatted === text) return;
        context.report({
          node: node.quasi,
          messageId: "format",
          fix: fixer => fixer.replaceTextRange([start, end], formatted),
        });
      },
    };
  },
};
