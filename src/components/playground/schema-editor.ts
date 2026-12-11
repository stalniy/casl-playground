import { LitElement, css, html, unsafeCSS, type PropertyValues } from "lit";
import type { MonacoHandle } from "./monaco-setup";
import monacoCSS from "../../../node_modules/monaco-editor/min/vs/editor/editor.main.css?inline";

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
  theme = "light";
  #editor?: MonacoHandle;
  protected firstUpdated() {
    void this.#mount();
  }

  protected updated(changed: PropertyValues<this>) {
    if (changed.has("value")) this.#editor?.setValue(this.value);
    if (changed.has("theme")) this.#editor?.setTheme(this.theme === "dark" ? "dark" : "light");
  }

  disconnectedCallback() {
    this.#editor?.dispose();
    this.#editor = undefined;
    super.disconnectedCallback();
  }

  async #mount() {
    const { mountMonaco } = await import("./monaco-setup");
    if (!this.isConnected || this.#editor) return;
    this.#editor = mountMonaco(
      this.renderRoot.querySelector<HTMLElement>(".mount")!,
      this.value,
      this.theme === "dark" ? "dark" : "light",
      (value) => {
        this.value = value;
        this.dispatchEvent(new CustomEvent("schema-input", { detail: value, bubbles: true }));
      },
      () => {},
      this.language,
    );
  }

  render() {
    return html`<div class="mount" aria-label=${`${this.language.toUpperCase()} editor`}></div>`;
  }
}
if (!customElements.get("casl-schema-editor"))
  customElements.define("casl-schema-editor", SchemaEditor);
