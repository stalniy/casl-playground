import { css } from 'lit';

export const authorizationStyle = css`
  .authorize .body { padding-bottom: .9rem; resize: vertical; overflow: auto; min-height: 13rem; height: 25rem; max-height: 52rem }
  .authorization-summary { padding: .63rem; background: var(--raised); border: 1px solid var(--border); border-radius: 7px; margin-bottom: .65rem }
  .authorization-summary .meta { margin-top: .35rem; overflow-wrap: anywhere }
  .code-heading { justify-content: space-between; margin-bottom: .5rem }
  .policy-feedback { margin-top: .5rem }
  .policy-feedback { overflow-wrap: anywhere }
  .code-details { margin-top: .65rem }
  summary { cursor: pointer; font-size: .88rem; font-weight: 600 }

  @container playground (max-width: 760px) {
    .authorize .body { resize: none; height: auto; max-height: none }
  }
`;
