import { css, html } from "lit";
import type { ScenarioId } from "../../app/domain.ts";

export const docsLinkStyles = css`
  .docs-link {
    color: var(--accent);
    font-size: .875rem;
    text-underline-offset: .18em
  }
  .docs-link:hover {
    color: var(--text)
  }
  .panel-head .docs-link, .trace-step-head .docs-link {
    display: inline-flex;
    align-items: center;
    min-height: 1.5rem
  }
`;

const scenarioDocs = {
  claims: ["cookbook/claim-authorization/", "Claim-based authorization"],
  actions: ["guide/intro/#basics", "Actions and subjects"],
  rbac: ["cookbook/roles-with-static-permissions/", "Roles with predefined permissions"],
  abac: ["guide/conditions-in-depth/", "Attribute-based conditions"],
  rebac: ["guide/conditions-in-depth/#match-several-properties-of-a-nested-array-property", "Nested membership checks"],
} as const satisfies Record<ScenarioId, readonly [path: string, label: string]>;

export function docsLink(path: string, label: string) {
  return html`
    <a
      class="docs-link"
      href=${`https://casl.js.org/v7/en/${path}`}
      target="_blank"
      rel="noopener noreferrer"
      aria-label=${`${label} (opens in a new tab)`}
    >${label}</a>
  `;
}

export function scenarioDocsLink(scenario: ScenarioId) {
  const [path, label] = scenarioDocs[scenario];
  return docsLink(path, label);
}
