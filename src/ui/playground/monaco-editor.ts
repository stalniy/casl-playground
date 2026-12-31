import { LitElement, css, html, nothing, type PropertyValues } from "lit";
import type { MonacoHandle } from "./monaco-setup.ts";
import type { Theme } from "./chrome.ts";

export abstract class MonacoEditor extends LitElement {
  static properties = {
    value: { type: String },
    theme: { type: String },
    deferred: { attribute: false },
  };

  static styles = [css`
    :host {
      display: block;
      min-width: 0
    }
    .mount {
      box-sizing: border-box;
      height: clamp(14rem, calc(100dvh - 19rem), 48rem);
      overflow: hidden;
      border: 1px solid var(--border);
      border-radius: 6px;
    }
    .feedback {
      margin: .4rem 0 0;
      color: var(--muted);
      font-size: .8125rem
    }
    .error {
      color: var(--danger)
    }
    pre {
      max-height: 22rem;
      overflow: auto;
      white-space: pre-wrap
    }
  `];

  value = "";
  theme: Theme = "auto";
  deferred = false;
  abstract language: string;
  protected abstract inputEvent: string;
  protected abstract editorLabel: string;
  #editor?: MonacoHandle;
  #loading = false;
  #version = 0;
  #error = "";
  #languageError = "";
  readonly #visibility = new ResizeObserver(([entry]) => {
    if (entry.contentRect.width > 0) void this.#mount();
  });

  readonly #scheme = matchMedia("(prefers-color-scheme: dark)");
  readonly #schemeChanged = () => this.#editor?.setTheme(this.#effectiveTheme());

  connectedCallback() {
    super.connectedCallback();
    this.#scheme.addEventListener("change", this.#schemeChanged);
    if (this.hasUpdated) this.#observeMount();
  }

  disconnectedCallback() {
    this.#version++;
    this.#loading = false;
    this.#visibility.disconnect();
    this.#scheme.removeEventListener("change", this.#schemeChanged);
    this.#editor?.dispose();
    this.#editor = undefined;
    super.disconnectedCallback();
  }

  protected updated(changed: PropertyValues<this>) {
    if (changed.has("deferred")) this.#observeMount();
    this.#editor?.setDeclarations(this.declarations());
    this.#editor?.setValue(this.displayValue());
    this.#editor?.restrictEditing(this.lockedLines());
    if (changed.has("theme")) this.#schemeChanged();
  }

  protected displayValue() {
    return this.value;
  }

  protected inputValue(value: string) {
    return value;
  }

  protected fallbackValue() {
    return this.value;
  }

  protected lockedLines(): number[] {
    return [];
  }

  protected declarations(): string {
    return "";
  }

  protected typeScriptValidation(value: string, declarations: string) {
    return this.#editor?.validationFor(value, declarations) ?? "pending";
  }

  #effectiveTheme(): "light" | "dark" {
    return this.theme === "auto" ? (this.#scheme.matches ? "dark" : "light") : this.theme;
  }

  #observeMount() {
    this.#visibility.disconnect();
    if (this.deferred || this.#editor || this.#loading || !this.isConnected) return;
    const mount = this.renderRoot.querySelector(".mount");
    if (mount) this.#visibility.observe(mount);
  }

  async #mount() {
    if (this.deferred || this.#editor || this.#loading || !this.isConnected) return;
    this.#visibility.disconnect();
    const version = this.#version;
    this.#loading = true;
    this.#error = "";
    this.#languageError = "";
    this.requestUpdate();
    try {
      const { mountMonaco } = await import("./monaco-setup.ts");
      await this.updateComplete;
      if (!this.isConnected || version !== this.#version) return;
      const mount = this.renderRoot.querySelector<HTMLElement>(".mount");
      if (!mount) return;
      this.#editor = mountMonaco(
        mount,
        this.displayValue(),
        this.#effectiveTheme(),
        (value) => {
          const input = this.inputValue(value);
          if (input === this.value) return;
          this.value = input;
          this.dispatchEvent(new CustomEvent(this.inputEvent, { detail: input, bubbles: true }));
        },
        (message) => {
          this.#languageError = `TypeScript hints unavailable: ${message}`;
          this.requestUpdate();
        },
        () => this.dispatchEvent(new Event("validation-change")),
        this.language,
      );
      this.#editor.restrictEditing(this.lockedLines());
      this.#editor.setDeclarations(this.declarations());
    }
    catch (error) {
      if (version !== this.#version) return;
      this.#error = error instanceof Error ? error.message : String(error);
      this.requestUpdate();
    }
    finally {
      if (version === this.#version) this.#loading = false;
    }
  }

  focus() {
    this.#editor?.focus();
  }

  #retry() {
    void this.#mount();
  }

  render() {
    return html`
      <div class="mount" aria-label=${this.editorLabel}></div>
      ${this.#error
        ? html`
          <p class="feedback error" role="alert">Editor failed to load: ${this.#error}</p>
        <pre><code>${this.fallbackValue()}</code></pre>
          <button class="btn" type="button" @click=${this.#retry}>Retry editor</button>
      `
        : nothing}
      ${this.#languageError
        ? html`<p class="feedback" role="status">${this.#languageError}</p>`
        : nothing}
    `;
  }
}
