import { LitElement, html } from "lit";
import { map } from "lit/directives/map.js";
import { sharedStyles } from "./styles.ts";

export class Tabs extends LitElement {
  static styles = sharedStyles;

  static properties = {
    items: { attribute: false },
    selected: { type: String },
    label: { type: String },
  };

  items: readonly string[] = [];
  selected = "";
  label = "";

  #selectTab(event: Event) {
    const { value } = event.currentTarget as HTMLButtonElement;
    this.dispatchEvent(new CustomEvent("tab-change", { detail: value }));
  }

  render() {
    return html`
      <div class="tabs" aria-label=${this.label}>
        ${map(this.items, item =>
          html`
            <button
              class="btn"
              aria-pressed=${this.selected === item}
              value=${item}
              @click=${this.#selectTab}
            >${item}</button>
          `)}
      </div>
      <slot></slot>
    `;
  }
}

customElements.define("casl-tabs", Tabs);
