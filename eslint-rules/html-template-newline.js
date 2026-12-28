export default {
  meta: {
    type: "layout",
    docs: { description: "Start multiline HTML templates on a new line" },
    fixable: "whitespace",
    schema: [],
    messages: { newline: "Place the first tag of a multiline HTML template on a new line." },
  },
  create(context) {
    const source = context.sourceCode;
    return {
      "TaggedTemplateExpression[tag.type='Identifier'][tag.name='html']"(node) {
        const { quasi } = node;
        if (quasi.loc.start.line === quasi.loc.end.line) return;

        const leading = quasi.quasis[0].value.raw.match(/^[ \t]*(?=<)/);
        if (!leading) return;

        const start = quasi.range[0] + 1;
        const indent = source.lines[quasi.loc.start.line - 1].match(/^[ \t]*/)[0];
        const eol = source.text.match(/\r\n|\n|\r/)?.[0] ?? "\n";
        context.report({
          node: quasi,
          messageId: "newline",
          fix: fixer => fixer.replaceTextRange([start, start + leading[0].length], eol + indent + "  "),
        });
      },
    };
  },
};
