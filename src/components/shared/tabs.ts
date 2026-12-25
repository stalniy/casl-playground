import { LitElement, html } from "lit";
import { sharedStyles } from "./styles";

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

  render() {
    return html`
      <div class="tabs" aria-label=${this.label}>
        ${this.items.map(item =>
          html`
            <button
              class="btn"
              aria-pressed=${this.selected === item}
              @click=${() => this.dispatchEvent(new CustomEvent("tab-change", { detail: item }))}
            >${item}</button>
          `)}
      </div>
      <slot></slot>
    `;
  }
}

customElements.define("casl-tabs", Tabs);
