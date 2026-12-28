import { LitElement, html, css } from "lit";
import type { EntityType } from "../../app/domain";
import { sharedStyles } from "../shared/styles";

export class EntityNavigation extends LitElement {
  static styles = [sharedStyles, css`
    :host {
      display: block
    }
    .dynamic-nav {
      display: flex;
      gap: .1rem;
      overflow-x: auto;
      padding: .5rem;
      border-bottom: 1px solid var(--border);
      background: var(--raised)
    }
    .dynamic-nav button {
      display: flex;
      flex: 0 0 auto;
      align-items: center;
      gap: .5rem;
      text-align: left;
      border-color: transparent;
      background: transparent;
      font-size: .82rem
    }
    .dynamic-nav button[aria-current=page] {
      background: var(--accent-bg);
      color: var(--accent)
    }
    .dynamic-nav small {
      color: var(--muted);
      min-width: 1ch;
      text-align: end
    }
  `];

  static properties = {
    entities: { attribute: false },
    selected: { type: String },
    disabled: { type: Boolean },
    selectEntity: { attribute: false },
  };

  entities: EntityType[] = [];
  selected = "";
  disabled = false;
  selectEntity!: (table: string) => void;

  render() {
    return html`<nav class="dynamic-nav" aria-label="Entities">
        ${this.entities.map(
          item =>
            html`
              <button
                class="btn"
                aria-current=${item.table === this.selected ? "page" : "false"}
                ?disabled=${this.disabled}
                @click=${() => {
                  this.selectEntity(item.table);
                }}
              >
                ${item.name}
              </button>`,
        )}
      </nav>`;
  }
}
if (!customElements.get("casl-entity-navigation"))
  customElements.define("casl-entity-navigation", EntityNavigation);
