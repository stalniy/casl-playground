import { LitElement, html, css, nothing } from "lit";
import { sharedStyles } from "../shared/styles";
import type { ScenarioId } from "../../app/domain";
import { scenarios, type Scenario } from "../../scenarios";
import { scenarioDocsLink } from "../shared/docs-link";

export class ScenarioPicker extends LitElement {
  static properties = {
    scenario: { attribute: false },
  };

  scenario!: Scenario;

  static styles = [sharedStyles, css`
    :host {
      display: block;
      min-width: 0
    }
    .scenario {
      margin-bottom: .9rem;
      padding-bottom: .8rem;
      border-bottom: 1px solid var(--border)
    }
    .scenario-select {
      display: flex;
      gap: 1rem;
      font-size: .85rem;
      align-items: center
    }
    .scenario-select > * {
      flex: 0 0 auto;
    }
    .scenario-info {
      padding-top: .55rem;
      display: flex;
      gap: .55rem 1rem;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap
    }
    .scenario-info p {
      flex: 1 1 18rem;
      color: var(--muted);
      font-size: .875rem
    }
    .scenario-info .docs-link {
      display: inline-block;
      max-width: 100%
    }
    .docs-link {
      color: var(--accent);
      font-size: .875rem;
      text-underline-offset: .18em
    }
    .docs-link:hover {
      color: var(--text)
    }
  `];

  render() {
    const scenario = this.scenario;
    if (!scenario) return nothing;

    return html`
      <section class="scenario" aria-label="Authorization scenarios">
        <label class="scenario-select">
          <select aria-label="Scenario"
            @change=${(event: Event) => {
              const select = event.target as HTMLSelectElement;
              const change = new CustomEvent<ScenarioId>("scenario-select", {
                detail: select.value as ScenarioId,
                bubbles: true,
                composed: true,
                cancelable: true,
              });
              if (!this.dispatchEvent(change)) select.value = this.scenario.id;
            }}>
            ${scenarios.map(item => html`
              <option value=${item.id} ?selected=${item.id === scenario.id}>${item.label}</option>
            `)}
          </select>
          ${scenarioDocsLink(scenario.id)}
        </label>
        <div class="scenario-info">
          <p>${scenario.description}</p>
        </div>
      </section>
    `;
  }
}

if (!customElements.get("casl-scenario-picker")) customElements.define("casl-scenario-picker", ScenarioPicker);
