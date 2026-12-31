import { LitElement, html, css, nothing } from "lit";
import { map } from "lit/directives/map.js";
import type { Identity } from "../../app/domain.ts";
import { sharedStyles } from "../shared/styles.ts";

export class IdentitySelector extends LitElement {
  static styles = [sharedStyles, css`
    :host {
      display: block
    }
    .identity {
      display: flex;
      justify-content: space-between;
      gap: .55rem;
      align-items: center;
      flex-wrap: wrap;
      padding: .6rem .8rem;
      border-bottom: 1px solid var(--border)
    }
    .identity label {
      display: flex;
      align-items: center;
      gap: .5rem;
      flex-wrap: wrap;
      min-width: 0
    }
    .identity select {
      max-width: 100%
    }
    .identity-tenant {
      display: flex;
      align-items: baseline;
      gap: .4rem;
      min-width: 0;
      margin: 0;
      color: var(--muted);
      font-size: .77rem
    }
    .identity-tenant code {
      color: var(--text);
      overflow-wrap: anywhere
    }
  `];

  static properties = {
    users: { attribute: false },
    user: { attribute: false },
    selectIdentity: { attribute: false },
  };

  users: Identity[] = [];
  user?: Identity;
  selectIdentity!: (id: string) => void;

  #selectIdentity(event: Event) {
    this.selectIdentity((event.target as HTMLSelectElement).value);
  }

  render() {
    return html`
      <div class="identity">
        <label
        >Acting as
          <select
            aria-label="Current user"
            aria-describedby=${this.user ? "actor-tenant" : nothing}
            @change=${this.#selectIdentity}
          >
            ${map(
              this.users,
              user =>
                html`
                  <option value=${user.id} ?selected=${user.id === this.user?.id}>
                    ${user.name} (${user.role})
                  </option>`,
            )}
          </select>
        </label>
        ${this.user
          ? html`
            <p
              class="identity-tenant"
              id="actor-tenant"
            >Tenant ID <code>${this.user.tenantId}</code></p>`
          : nothing}
      </div>`;
  }
}
if (!customElements.get("casl-identity-selector"))
  customElements.define("casl-identity-selector", IdentitySelector);
