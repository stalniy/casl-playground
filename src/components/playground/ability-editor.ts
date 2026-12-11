import { LitElement, css, html, nothing, type PropertyValues, unsafeCSS } from "lit";
import type { MonacoHandle } from "./monaco-setup";
import type { Theme } from "./chrome";
import monacoCSS from "../../../node_modules/monaco-editor/min/vs/editor/editor.main.css?inline";

export class AbilityEditor extends LitElement {
  static properties = {
    value: { type: String },
    applied: { type: String },
    theme: { type: String },
  };

  static styles = [
    unsafeCSS(monacoCSS),
    css`
      :host {
        display: block;
        min-width: 0;
      }
      .mount {
        border: 1px solid var(--border);
        border-radius: 6px;
        height: 22rem;
        min-height: 12rem;
        resize: vertical;
      }
      .feedback {
        margin: 0.4rem 0 0;
        color: var(--muted);
        font-size: 0.8125rem;
      }
      .error {
        color: var(--danger);
      }
      pre {
        max-height: 22rem;
        overflow: auto;
        white-space: pre-wrap;
      }
    `,
  ];

  value = "";
  applied = "";
  theme: Theme = "auto";
  #editor?: MonacoHandle;
  #loading = false;
  #error = "";
  #languageError = "";
  readonly #scheme = matchMedia("(prefers-color-scheme: dark)");
  readonly #schemeChanged = () => this.#editor?.setTheme(this.#effectiveTheme());

  connectedCallback() {
    super.connectedCallback();
    this.#scheme.addEventListener("change", this.#schemeChanged);
    if (this.hasUpdated) void this.#mount();
  }

  disconnectedCallback() {
    this.#scheme.removeEventListener("change", this.#schemeChanged);
    this.#editor?.dispose();
    this.#editor = undefined;
    super.disconnectedCallback();
  }

  protected firstUpdated() {
    void this.#mount();
  }

  protected updated(changed: PropertyValues<this>) {
    if (changed.has("value")) this.#editor?.setValue(this.value);
    if (changed.has("theme")) this.#schemeChanged();
  }

  #effectiveTheme(): "light" | "dark" {
    return this.theme === "auto" ? (this.#scheme.matches ? "dark" : "light") : this.theme;
  }

  async #mount() {
    if (this.#editor || this.#loading || !this.isConnected) return;
    this.#loading = true;
    this.#error = "";
    this.requestUpdate();
    try {
      const { mountMonaco } = await import("./monaco-setup");
      if (!this.isConnected) return;
      await this.updateComplete;
      const mount = this.renderRoot.querySelector<HTMLElement>(".mount");
      if (!mount) return;
      this.#editor = mountMonaco(
        mount,
        this.value,
        this.#effectiveTheme(),
        (value) => {
          if (value === this.value) return;
          this.value = value;
          this.dispatchEvent(new CustomEvent("ability-input", { detail: value, bubbles: true }));
        },
        (message) => {
          this.#languageError = `TypeScript hints unavailable: ${message}`;
          this.requestUpdate();
        },
      );
    }
    catch (error) {
      this.#error = error instanceof Error ? error.message : String(error);
      this.requestUpdate();
    }
    finally {
      this.#loading = false;
    }
  }

  focus() {
    this.#editor?.focus();
  }

  render() {
    return html`
      <div class="mount" aria-label="Ability definition editor"></div>
      ${this.#error
        ? html`
          <p class="feedback error" role="alert">Editor failed to load: ${this.#error}</p>
            <pre><code>${this.applied}</code></pre>
          <button type="button" @click=${() => void this.#mount()}>Retry editor</button>
          `
        : nothing}
      ${this.#languageError
        ? html`<p class="feedback" role="status">${this.#languageError}</p>`
        : nothing}
    `;
  }
}

if (!customElements.get("casl-ability-editor"))
  customElements.define("casl-ability-editor", AbilityEditor);
