import { LitElement, html, nothing } from 'lit';
import type { ScenarioId } from '../../app/domain';
import { scenarios, type Scenario } from '../../scenarios';
import { scenarioDocsLink } from '../shared/docs-link';

export class ScenarioPicker extends LitElement {
  static properties = {
    scenario: { attribute: false },
    selectScenario: { attribute: false },
  };

  scenario!: Scenario;
  selectScenario!: (id: ScenarioId) => boolean;

  protected createRenderRoot() { return this; }

  render() {
    const scenario = this.scenario;
    if (!scenario) return nothing;

    return html`
      <section class="scenario" aria-label="Authorization scenarios">
        <label class="scenario-select">
          <select aria-label="Scenario"
            @change=${(event: Event) => {
              const select = event.target as HTMLSelectElement;
              if (!this.selectScenario(select.value as ScenarioId)) select.value = this.scenario.id;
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

if (!customElements.get('casl-scenario-picker')) customElements.define('casl-scenario-picker', ScenarioPicker);
