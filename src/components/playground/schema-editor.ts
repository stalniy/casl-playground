import { LitElement, css, html, unsafeCSS, type PropertyValues } from "lit";
import type { Theme } from "./chrome";
import type { MonacoHandle } from "./monaco-setup";
import monacoCSS from "../../../node_modules/monaco-editor/min/vs/editor/editor.main.css?inline";
const sqlPrefix = `-- built-in users table is read-only.
CREATE TABLE users (
  id TEXT PRIMARY KEY NOT NULL DEFAULT gen_random_uuid()::text,
  name TEXT NOT NULL,
  role role NOT NULL,
  "tenantId" tenant NOT NULL
);
-- end of readonly definition
`;

export class SchemaEditor extends LitElement {
  static properties = {
    value: { type: String },
    language: { type: String },
    theme: { type: String },
  };

  static styles = [
    unsafeCSS(monacoCSS),
    css`
      :host {
        display: block;
      }
      .mount {
        height: 16rem;
        border: 1px solid var(--border);
        border-radius: 6px;
        resize: vertical;
        overflow: hidden;
      }
    `,
  ];

  value = "";
  language = "sql";
  theme: Theme = "auto";
  #editor?: MonacoHandle;
  readonly #scheme = matchMedia("(prefers-color-scheme: dark)");
  readonly #schemeChanged = () => this.#editor?.setTheme(this.#effectiveTheme());

  connectedCallback() {
    super.connectedCallback();
    this.#scheme.addEventListener("change", this.#schemeChanged);
    if (this.hasUpdated) void this.#mount();
  }

  #effectiveTheme(): "light" | "dark" {
    return this.theme === "auto" ? (this.#scheme.matches ? "dark" : "light") : this.theme;
  }

  protected firstUpdated() {
    void this.#mount();
  }

  protected updated(changed: PropertyValues<this>) {
    if (changed.has("value")) this.#editor?.setValue(this.#displayValue());
    if (changed.has("theme")) this.#schemeChanged();
  }

  disconnectedCallback() {
    this.#scheme.removeEventListener("change", this.#schemeChanged);
    this.#editor?.dispose();
    this.#editor = undefined;
    super.disconnectedCallback();
  }

  async #mount() {
    const { mountMonaco } = await import("./monaco-setup");
    if (!this.isConnected || this.#editor) return;
    this.#editor = mountMonaco(
      this.renderRoot.querySelector<HTMLElement>(".mount")!,
      this.#displayValue(),
      this.#effectiveTheme(),
      (value) => {
        const editableValue = this.language === "sql" ? value.slice(sqlPrefix.length) : value;
        this.value = editableValue;
        this.dispatchEvent(new CustomEvent("schema-input", { detail: editableValue, bubbles: true }));
      },
      () => {},
      this.language,
    );
    if (this.language === "sql")
      this.#editor.restrictEditing(sqlPrefix.trimEnd().split("\n").map((_, index) => index + 1));
  }

  #displayValue() {
    return this.language === "sql" ? sqlPrefix + this.value : this.value;
  }

  render() {
    return html`<div class="mount" aria-label=${`${this.language.toUpperCase()} editor`}></div>`;
  }
}
if (!customElements.get("casl-schema-editor"))
  customElements.define("casl-schema-editor", SchemaEditor);
