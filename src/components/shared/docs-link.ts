import { html } from 'lit';
import type { RelationshipMode, ScenarioId } from '../../app/domain';

const scenarioDocs = {
  claims: ['cookbook/claim-authorization/', 'Claim-based authorization'],
  actions: ['guide/define-rules/#rules', 'Actions and subjects'],
  rbac: ['cookbook/roles-with-static-permissions/', 'Roles with predefined permissions'],
  abac: ['guide/conditions-in-depth/', 'Attribute-based conditions'],
  rebac: ['guide/conditions-in-depth/#match-one-of-few-items-in-an-array-property', 'Filter by related record'],
} as const satisfies Record<ScenarioId, readonly [path: string, label: string]>;

export function docsLink(path: string, label: string) {
  return html`<a
      class="docs-link"
      href=${`https://casl.js.org/v7/en/${path}`}
      target="_blank"
      rel="noopener noreferrer"
      aria-label=${`${label} (opens in a new tab)`}
    >${label}</a>`;
}

export function scenarioDocsLink(scenario: ScenarioId, relationships: RelationshipMode) {
  if (scenario === 'rebac' && relationships === 'sql') {
    return docsLink('guide/conditions-in-depth/#match-several-properties-of-a-nested-array-property', 'Nested membership checks');
  }
  const [path, label] = scenarioDocs[scenario];
  return docsLink(path, label);
}
