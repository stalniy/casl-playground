import { LitElement, html, css } from "lit";
import { map } from "lit/directives/map.js";
import { icon } from "../shared/icon";
import { sharedStyles } from "../shared/styles";
import type { RuntimeState, Theme } from "./chrome";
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
  };

  swState: RuntimeState = "starting";
  theme: Theme = "auto";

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
        margin-inline: auto
      }
      .top-inner {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: .7rem;
        padding: .85rem 1.5rem
      }
      .brand-group {
        display: flex;
        align-items: center;
        gap: .7rem;
        min-width: 0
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
      .feedback-link {
        display: grid;
        place-items: center;
        flex: none;
        width: 2.25rem;
        height: 2.25rem;
        padding: 0;
        background: var(--raised)
      }
      .feedback-link svg {
        width: 1.125rem;
        height: 1.125rem
      }
      .top-actions {
        margin-inline-start: auto;
        justify-content: flex-end
      }
      .examples-link {
        color: var(--accent);
        font-size: .875rem;
        text-underline-offset: .18em
      }
      .examples-link {
        padding: .38rem .25rem
      }
      .examples-link:hover {
        color: var(--text)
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
          padding: .65rem .8rem
        }
        .runtime {
          font-size: .73rem
        }
      }
      @container playground (max-width: 400px) {
        .runtime {
          display: none
        }
        .top-inner {
          padding-inline: .5rem
        }
      }
    `,
  ];

  #setTheme = (event: Event) => {
    this.dispatchEvent(new CustomEvent<Theme>("theme-change", {
      detail: (event.target as HTMLSelectElement).value as Theme,
    }));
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
          <div class="group top-actions">
            <a
              class="examples-link"
              href="https://github.com/stalniy/casl-examples"
              target="_blank"
              rel="noopener noreferrer"
            >More examples</a>
            <a
              class="header-link feedback-link"
              href="https://github.com/stalniy/casl/discussions/new?category=playground"
              target="_blank"
              rel="noopener noreferrer"
              title="Questions &amp; feedback"
              aria-label="Questions &amp; feedback (opens GitHub in a new tab)"
            >${icon("feedback")}</a>
            <a
              class="header-link"
              href="https://github.com/stalniy/casl-playground/"
              target="_blank"
              rel="noopener noreferrer"
            >About</a>
            <select
              aria-label="Theme"
              @change=${this.#setTheme}
            >
              ${map(
                THEMES,
                item => html`
                  <option value=${item} ?selected=${this.theme === item}>
                    ${item === "auto" ? "System" : item[0].toUpperCase() + item.slice(1)}
                  </option>
                `,
              )}
            </select>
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
