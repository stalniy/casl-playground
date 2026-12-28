import html from "@html-eslint/eslint-plugin";
import { Linter } from "eslint";
import { describe, expect, it } from "vitest";
import htmlTemplateNewline from "../eslint-rules/html-template-newline.js";

const linter = new Linter();
const config = {
  plugins: { html, local: { rules: { "html-template-newline": htmlTemplateNewline } } },
  rules: { "local/html-template-newline": "error", "html/indent": ["error", 2] },
};

describe("HTML template newlines through ESLint", () => {
  it("aligns opening and closing tags of a multiline template", () => {
    const input = "function render() {\n  return html`<div>\n      <span>Text</span>\n    </div>`;\n}";
    const output = "function render() {\n  return html`\n    <div>\n      <span>Text</span>\n    </div>`;\n}";
    expect(linter.verifyAndFix(input, config)).toMatchObject({ fixed: true, output, messages: [] });
    expect(linter.verifyAndFix(output, config)).toMatchObject({ fixed: false, messages: [] });
  });

  it("formats nested templates and preserves interpolations", () => {
    const input = "const markup = html`<div>\n    ${items.map(item => html`<span\n        title=${item.name}\n      >${item.name}</span>`)}\n  </div>`;";
    const output = "const markup = html`\n  <div>\n    ${items.map(item => html`\n      <span\n        title=${item.name}\n      >${item.name}</span>`)}\n  </div>`;";
    expect(linter.verifyAndFix(input, config)).toMatchObject({ fixed: true, output, messages: [] });
  });

  it("replaces leading spaces and preserves CRLF line endings", () => {
    const input = "const markup = html`  <div>\r\n  </div>`;\r\n";
    const output = "const markup = html`\r\n  <div>\r\n  </div>`;\r\n";
    expect(linter.verifyAndFix(input, config)).toMatchObject({ fixed: true, output, messages: [] });
  });

  it.each([
    "const markup = html`<p>Text</p>`;",
    "const markup = html`\n  <p>Text</p>`;",
    "const text = `first\nsecond`;",
    "const style = css`p {\n  color: red;\n}`;",
  ])("accepts correctly formatted or unrelated templates: %s", (code) => {
    expect(linter.verifyAndFix(code, config)).toMatchObject({ fixed: false, output: code, messages: [] });
  });
});
