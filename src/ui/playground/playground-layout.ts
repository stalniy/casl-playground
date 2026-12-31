import { LitElement, html, css } from "lit";
import { map } from "lit/directives/map.js";
import { sharedStyles } from "../shared/styles.ts";
import type { RuntimeState, Theme } from "./chrome.ts";
import "./header.ts";
import "./playground-notifications.ts";
import "../shared/tabs.ts";
import { playgroundStyle } from "./playground-style.ts";

export type Area = "Application" | "Settings" | "Inspector";

export class PlaygroundLayout extends LitElement {
  static properties = {
    mode: { reflect: true },
    theme: {},
    runtime: {},
    error: {},
    rulesError: {},
    persistenceWarning: { type: Boolean },
    retry: { attribute: false },
    _area: { state: true },
  };

  static styles = [sharedStyles, playgroundStyle, css`
    :host {
      display: block
    }
  `];

  mode = "full";
  theme: Theme = "auto";
  runtime: RuntimeState = "starting";
  error = "";
  rulesError?: string;
  persistenceWarning = false;
  retry?: () => void;
  private _area: Area = "Application";
  readonly #chromeObserver = new ResizeObserver(() => this.#measureWorkspaceOffset());

  connectedCallback() {
    super.connectedCallback();
    void this.updateComplete.then(() => {
      if (!this.isConnected) return;
      for (const element of this.renderRoot.querySelectorAll(
        "casl-playground-header, .intro, casl-playground-notifications",
      )) this.#chromeObserver.observe(element);
      this.#measureWorkspaceOffset();
    });
  }

  disconnectedCallback() {
    this.#chromeObserver.disconnect();
    super.disconnectedCallback();
  }

  #measureWorkspaceOffset() {
    const shell = this.renderRoot.querySelector<HTMLElement>(".shell")!;
    const layout = this.renderRoot.querySelector<HTMLElement>(".layout")!;
    const offset = layout.getBoundingClientRect().top - shell.getBoundingClientRect().top;
    layout.style.setProperty("--workspace-offset", `${offset}px`);
  }

  #keepFocusVisible(event: FocusEvent) {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    requestAnimationFrame(() => {
      if (!target.matches(":focus-visible")) return;
      const topbar = this.renderRoot.querySelector("casl-playground-header");
      if (topbar
        && target.getBoundingClientRect().top < topbar.getBoundingClientRect().bottom + 4) {
        target.scrollIntoView({ block: "center", inline: "nearest" });
      }
    });
  }

  #changeTheme(event: CustomEvent<Theme>) {
    this.dispatchEvent(new CustomEvent("theme-change", { detail: event.detail }));
  }

  #changeArea(event: CustomEvent<Area>) {
    this._area = event.detail;
    this.dispatchEvent(new CustomEvent("area-change", { detail: event.detail }));
  }

  render() {
    return html`
      <div class="shell">
        <casl-playground-header sw-state=${this.runtime} theme=${this.theme}
          @theme-change=${this.#changeTheme}>
          <slot name="session-actions" slot="session-actions"></slot>
        </casl-playground-header>
        <main class="main" @focusin=${this.#keepFocusVisible}>
          <div class="intro">
            <div>
              <h1>Define permissions once. Enforce them everywhere.</h1>
              <p>Inspect the same CASL rules in the UI, API, and PostgreSQL.</p>
            </div>
          </div>
          <casl-playground-notifications .error=${this.error} .runtime=${this.runtime}
            .rulesError=${this.rulesError} .persistenceWarning=${this.persistenceWarning}
            .retry=${this.retry}></casl-playground-notifications>
          <casl-tabs class="mobile-tabs" .items=${["Application", "Settings", "Inspector"]}
            .selected=${this._area} label="Playground area" @tab-change=${this.#changeArea}></casl-tabs>
          <div class="layout">
            ${map(["Application", "Settings", "Inspector"] as const, area => html`
              <div class="area" data-active=${this._area === area}>
                <slot name=${area.toLowerCase()}></slot>
              </div>`)}
          </div>
          <footer class="session-note">
            <small>Browser-local simulation · PGlite · IndexedDB</small>
          </footer>
        </main>
      </div>`;
  }
}

customElements.define("casl-playground-layout", PlaygroundLayout);

declare global {
  interface HTMLElementTagNameMap {
    "casl-playground-layout": PlaygroundLayout;
  }
}
