import { LitElement, html, css } from "lit";
import { map } from "lit/directives/map.js";
import { sharedStyles } from "../shared/styles.ts";
import type { RuntimeState, Theme } from "./chrome.ts";
import caslLogo from "./casl-logo.png";

const SERVICE_WORKER_STATUS = {
  starting: "Starting browser runtime",
  ready: "Service Worker active",
  error: "Runtime unavailable",
};

const THEMES = ["auto", "light", "dark"] as const;

export class CaslPlaygroundHeader extends LitElement {
  static properties = {
    swState: { attribute: "sw-state" },
    theme: { type: String },
    _toolsOpen: { state: true },
  };

  swState: RuntimeState = "starting";
  theme: Theme = "auto";
  private _toolsOpen = false;

  static styles = [
    sharedStyles,
    css`
      :host {
        display: block;
        position: sticky;
        inset-block-start: 0;
        z-index: 3;
        background: var(--surface);
        border-bottom: 1px solid var(--border)
      }
      .top-inner {
        max-width: 1480px;
        margin-inline: auto;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: .6rem 1rem;
        padding: .6rem 1.5rem
      }
      .brand-group {
        display: flex;
        align-items: center;
        gap: .7rem;
        min-width: 0;
        margin-inline-end: auto
      }
      .brand {
        display: flex;
        align-items: center;
        gap: .68rem;
        flex: none
      }
      .mark {
        width: 2.2rem;
        height: 2.2rem;
        flex: none
      }
      .brand strong {
        font-size: .98rem;
        letter-spacing: -.02em
      }
      .header-tools {
        display: flex;
        flex-wrap: wrap;
        justify-content: flex-end;
        align-items: center;
        gap: .6rem;
        margin-inline-start: auto
      }
      .session-actions {
        display: block;
        padding-inline-end: .7rem;
        border-inline-end: 1px solid var(--border)
      }
      .playground-tools {
        position: relative
      }
      .tools-trigger {
        display: inline-flex;
        align-items: center;
        gap: .45rem;
        min-block-size: 2.25rem;
        white-space: nowrap
      }
      .tools-trigger::after {
        content: '';
        inline-size: .38rem;
        block-size: .38rem;
        border: solid currentColor;
        border-width: 0 1px 1px 0;
        transform: translateY(-.1rem) rotate(45deg)
      }
      .tools-panel {
        position: absolute;
        inset-block-start: calc(100% + .4rem);
        inset-inline-end: 0;
        z-index: 1;
        min-inline-size: 10.5rem;
        padding: .5rem;
        background: var(--surface);
        border: 1px solid var(--border);
        border-radius: 8px;
        box-shadow: 0 8px 20px rgb(0 0 0 / .18)
      }
      .tools-panel:not([hidden]), .utility-links {
        display: grid;
        gap: .3rem
      }
      .tools-panel label {
        padding: .15rem .3rem;
        color: var(--muted)
      }
      .header-link, select {
        min-block-size: 2.25rem
      }
      .header-link {
        display: flex;
        align-items: center;
        border-color: transparent
      }
      .header-link:hover {
        background: var(--raised);
        border-color: var(--border)
      }
      .runtime {
        display: inline-flex;
        align-items: center;
        gap: .4rem;
        font-size: .81rem;
        color: var(--muted);
        cursor: help;
      }
      .runtime::before {
        content: '';
        width: .43rem;
        height: .43rem;
        border-radius: 50%;
        background: currentColor
      }
      .runtime[data-state=ready] {
        color: var(--accent)
      }
      .runtime[data-state=error] {
        color: var(--danger)
      }
      @container playground (max-width: 760px) {
        .top-inner {
          padding-inline: .8rem
        }
        .runtime {
          font-size: .73rem
        }
      }
      @container playground (max-width: 500px) {
        .session-actions {
          padding-inline-end: 0;
          border-inline-end: 0
        }
      }
      @container playground (max-width: 400px) {
        .runtime {
          display: none
        }
        .top-inner {
          padding-inline: .5rem
        }
        .header-tools {
          gap: .25rem
        }
        .tools-trigger {
          gap: .3rem;
          padding-inline: .25rem;
          font-size: .75rem
        }
      }
    `,
  ];

  #setTheme = (event: Event) => {
    this.dispatchEvent(new CustomEvent<Theme>("theme-change", {
      detail: (event.target as HTMLSelectElement).value as Theme,
    }));
  };

  #toggleTools() {
    this._toolsOpen = !this._toolsOpen;
  }

  #closeOnFocusOut = (event: FocusEvent) => {
    const tools = event.currentTarget as HTMLElement;
    if (!(event.relatedTarget instanceof Node) || !tools.contains(event.relatedTarget)) {
      this._toolsOpen = false;
    }
  };

  #closeOnEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !this._toolsOpen) return;
    const trigger = this.renderRoot.querySelector<HTMLButtonElement>(".tools-trigger");
    event.stopPropagation();
    this._toolsOpen = false;
    trigger?.focus();
  };

  render() {
    return html`
      <header>
        <div class="top-inner" part="inner">
          <div class="brand-group">
            <div class="brand">
              <img class="mark" src=${caslLogo} alt="" width="35" height="35" /><strong
              >CASL Playground</strong>
            </div>
            <span
              class="runtime"
              role="status"
              data-state="${this.swState}"
              title="${SERVICE_WORKER_STATUS[this.swState]}"
            ></span>
          </div>
          <div class="header-tools">
            <slot name="session-actions" class="session-actions"></slot>
            <div
              class="playground-tools"
              @focusout=${this.#closeOnFocusOut}
              @keydown=${this.#closeOnEscape}
            >
              <button
                class="btn tools-trigger"
                type="button"
                aria-expanded=${this._toolsOpen}
                aria-controls="playground-tools-panel"
                @click=${this.#toggleTools}
              >Playground</button>
              <div class="tools-panel" id="playground-tools-panel" ?hidden=${!this._toolsOpen}>
                <label for="theme-select">Theme</label>
                <select id="theme-select" @change=${this.#setTheme}>
                  ${map(
                    THEMES,
                    item => html`
                      <option value=${item} ?selected=${this.theme === item}>
                        ${item === "auto" ? "System" : item[0].toUpperCase() + item.slice(1)}
                      </option>
                    `,
                  )}
                </select>
                <div class="utility-links">
                  <a
                    class="header-link"
                    href="https://github.com/stalniy/casl-examples"
                    target="_blank"
                    rel="noopener noreferrer"
                  >More examples</a>
                  <a
                    class="header-link"
                    href="https://github.com/stalniy/casl/discussions/new?category=playground"
                    target="_blank"
                    rel="noopener noreferrer"
                  >Questions &amp; feedback</a>
                  <a
                    class="header-link"
                    href="https://github.com/stalniy/casl-playground/"
                    target="_blank"
                    rel="noopener noreferrer"
                  >About</a>
                </div>
              </div>
            </div>
          </div>
        </div>
      </header>
    `;
  }
}

customElements.define("casl-playground-header", CaslPlaygroundHeader);

declare global {
  interface HTMLElementTagNameMap {
    "casl-playground-header": CaslPlaygroundHeader;
  }
}
