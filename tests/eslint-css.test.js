import { Linter } from "eslint";
import { describe, expect, it } from "vitest";
import cssFormat from "../eslint-rules/css-format.js";

const linter = new Linter();
const config = {
  plugins: { local: { rules: { "css-format": cssFormat } } },
  rules: { "local/css-format": "error" },
};

function format(code) {
  return linter.verifyAndFix(code, config);
}

describe("CSS template formatting through ESLint", () => {
  it("expands declarations and nested blocks using the surrounding indentation", () => {
    const input = "class Editor {\n  static styles = css`@media (width > 10px) { .mount{ height: 22rem; min-height: 12rem } }`;\n}";
    const output = `class Editor {
  static styles = css\`
    @media (width > 10px) {
      .mount {
        height: 22rem;
        min-height: 12rem
      }
    }
  \`;
}`;
    expect(format(input).output).toBe(output);
    expect(format(output)).toMatchObject({ fixed: false, messages: [] });
  });

  it("formats declaration fragments", () => {
    expect(format("const theme = css`color: red; display: block;`;").output).toBe(
      "const theme = css`\n  color: red;\n  display: block;\n`;",
    );
  });

  it("preserves interpolations, including strings and nested templates inside expressions", () => {
    const input = 'const styles = css`:host { ${dark} } .x { color: ${pick({ value: ";}" })}; ${css`a { color: red; }`} }`;';
    const result = format(input);
    expect(result.output).toContain('color: ${pick({ value: ";}" })};');
    expect(result.output).toContain(":host {\n    ${dark}\n  }");
    expect(result.messages).toEqual([]);
    expect(format(result.output).fixed).toBe(false);
  });

  it("preserves punctuation in strings, comments, functions, selectors, and custom property values", () => {
    const input = 'const styles = css`[data-value=";}" ]{content: "a;{b}"; background: url(data:image/svg+xml;base64,a==); /* keep ;{} */ --tokens: {a; {b}}; color: red;}`;';
    const result = format(input);
    expect(result.output).toBe(`const styles = css\`
  [data-value=";}" ] {
    content: "a;{b}";
    background: url(data:image/svg+xml;base64,a==);
    /* keep ;{} */ --tokens: {a; {b}};
    color: red;
  }
\`;`);
    expect(result.messages).toEqual([]);
  });

  it("keeps multiline function arguments and expression contents intact", () => {
    const input = 'const styles = css`.x { color: ${choose(\n  "red",\n  "blue"\n)}; background: linear-gradient(\nred, blue\n); }`;';
    const result = format(input);
    expect(result.output).toContain('${choose(\n  "red",\n  "blue"\n)}');
    expect(result.output).toContain("linear-gradient(\nred, blue\n)");
    expect(format(result.output).fixed).toBe(false);
  });

  it("keeps expressions inside CSS strings and comments opaque", () => {
    const input = 'const styles = css`.x { content: "${pick({ value: \'";}\' })}"; /* ${"*/"} ;{} */ color: red; }`;';
    const result = format(input);
    expect(result.output).toContain('content: "${pick({ value: \'";}\' })}";');
    expect(result.output).toContain('/* ${"*/"} ;{} */ color: red;');
    expect(result.messages).toEqual([]);
    expect(format(result.output).fixed).toBe(false);
  });

  it("preserves CRLF line endings", () => {
    const result = format("const styles = css`.x { color: red; }`;\r\n");
    expect(result.output).toBe("const styles = css`\r\n  .x {\r\n    color: red;\r\n  }\r\n`;\r\n");
  });

  it.each([
    "const markup = html`<p>hello</p>`;",
    "const text = `.x { color: red; }`;",
    "const styles = css`.x { color: red;`;",
    'const styles = css`.x { content: "unterminated; }`;',
  ])("leaves unrelated templates and unbalanced CSS untouched: %s", (code) => {
    expect(format(code)).toMatchObject({ fixed: false, output: code, messages: [] });
  });
});
