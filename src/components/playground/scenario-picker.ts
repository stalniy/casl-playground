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
  selectScenario!: (id: ScenarioId) => void;

  protected createRenderRoot() { return this; }

  render() {
    const scenario = this.scenario;
    if (!scenario) return nothing;

    return html`
      <section class="scenario" aria-label="Authorization scenarios">
        <label class="scenario-select">
          Scenario
          <select aria-label="Scenario"
            @change=${(event: Event) => this.selectScenario((event.target as HTMLSelectElement).value as ScenarioId)}>
            ${scenarios.map(item => html`
              <option value=${item.id} ?selected=${item.id === scenario.id}>${item.label}</option>
            `)}
          </select>
        </label>
        <div class="scenario-info">
          <p>${scenario.description} ${scenarioDocsLink(scenario.id)}</p>
        </div>
      </section>
    `;
  }
}

if (!customElements.get('casl-scenario-picker')) customElements.define('casl-scenario-picker', ScenarioPicker);
