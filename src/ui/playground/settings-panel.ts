import { LitElement, html, css } from "lit";
import { panelStyles, sharedStyles } from "../shared/styles.ts";
import "../shared/tabs.ts";

type SettingsTab = "Authorization" | "Schema & Seeds";

export class SettingsPanel extends LitElement {
  static properties = { _tab: { state: true } };
  static styles = [sharedStyles, panelStyles, css`
    :host {
      display: grid;
      min-width: 0
    }
    .panel {
      max-block-size: var(--workspace-height, none);
      overflow: auto
    }
    [data-active=false] {
      display: none
    }
    @media (prefers-reduced-motion: no-preference) {
      [data-active=true] {
        animation: tab-enter 180ms ease-out both
      }
    }
    @keyframes tab-enter {
      from {
        opacity: .35;
        transform: translateY(3px)
      }
      to {
        opacity: 1;
        transform: translateY(0)
      }
    }
  `];

  private _tab: SettingsTab = "Authorization";

  #changeTab(event: CustomEvent<SettingsTab>) {
    this._tab = event.detail;
  }

  render() {
    return html`
      <div class="panel">
        <casl-tabs
          .items=${["Authorization", "Schema & Seeds"]}
          .selected=${this._tab}
          label="Settings"
          @tab-change=${this.#changeTab}
        >
          <div data-active=${this._tab === "Authorization"}><slot name="authorization"></slot></div>
          <div data-active=${this._tab === "Schema & Seeds"}><slot name="schema"></slot></div>
        </casl-tabs>
      </div>`;
  }
}

customElements.define("casl-settings-panel", SettingsPanel);
