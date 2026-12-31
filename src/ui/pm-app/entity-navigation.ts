import { LitElement, html, css } from "lit";
import { map } from "lit/directives/map.js";
import type { EntityTypeMetadata } from "../../app/domain.ts";
import { sharedStyles } from "../shared/styles.ts";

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

  entities: EntityTypeMetadata[] = [];
  selected = "";
  disabled = false;
  selectEntity!: (table: string) => void;

  #selectEntity(event: Event) {
    this.selectEntity((event.currentTarget as HTMLButtonElement).value);
  }

  render() {
    return html`
      <nav class="dynamic-nav" aria-label="Entities">
        ${map(
          this.entities,
          item =>
            html`
              <button
                class="btn"
                aria-current=${item.table === this.selected ? "page" : "false"}
                ?disabled=${this.disabled}
                value=${item.table}
                @click=${this.#selectEntity}
              >
                ${item.name}
              </button>`,
        )}
      </nav>`;
  }
}
if (!customElements.get("casl-entity-navigation"))
  customElements.define("casl-entity-navigation", EntityNavigation);
