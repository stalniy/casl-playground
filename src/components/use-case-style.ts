import { css } from 'lit';

export const useCaseStyles = css`
  :host([hidden]) { display: none }
  .case-toolbar { margin-bottom: .85rem }
  .case-toolbar .group { gap: .6rem }
  .case-toolbar label, .case-toolbar select { max-width: 100% }
  .case-toolbar .body { display: flex; justify-content: space-between; gap: .7rem; flex-wrap: wrap }
  .case-layout { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) }
  .case-tools { display: grid; min-width: 0; gap: .55rem }
  .case-tools > .tabs { background: var(--surface); border: 1px solid var(--border); border-radius: 9px }
  .case-tools > .tabs button:disabled { opacity: .66 }
  .case-main > .body { display: grid; gap: .8rem }
  .case-main p, .case-settings p { overflow-wrap: anywhere }
  .case-main label, .case-settings label, .code-field { display: grid; gap: .3rem; min-width: 0 }
  .identity-control { display: flex; align-items: end; gap: .35rem; min-width: 0 }
  .identity-control label { flex: 1 1 auto }
  .identity-control .add-user { inline-size: 2.25rem; block-size: 2.25rem; padding: 0; font-size: 1.15rem; line-height: 1 }
  .case-switch { margin-inline-start: auto }
  .case-editor { display: grid; gap: .8rem }
  .case-editor .group { align-items: end }
  .case-editor .policy-preset { align-items: center; gap: 20px }
  .case-editor .policy-preset > label { flex: 0 1 auto }
  .policy-preset .docs-link { max-width: 100%; margin-top: 17px }
  .case-editor .group > label { flex: 1 1 12rem }
  .case-editor textarea {
    width: 100%; min-height: 7rem; resize: vertical; font-family: var(--p-mono);
    font-size: .8125rem; line-height: 1.55; tab-size: 2; background: var(--inset);
  }
  .code-field { font-size: .875rem; --code-editor-min-height: 16rem }
  .case-error { margin-bottom: .85rem; overflow-wrap: anywhere }
  .case-status {
    position: fixed; inset-block-end: 1rem; inset-inline-end: 1rem; z-index: 4;
    max-width: min(24rem, calc(100vw - 2rem)); pointer-events: none;
  }
  .case-status p {
    padding: .65rem .85rem; border-radius: 6px; background: var(--accent-bg); color: var(--accent);
    box-shadow: 0 .4rem 1.2rem rgb(0 0 0 / .15); font-size: .875rem; font-weight: 650;
    overflow-wrap: anywhere;
  }
  @media (prefers-reduced-motion: no-preference) {
    .case-status p { animation: case-status-enter 180ms ease-out both }
  }
  @keyframes case-status-enter {
    from { opacity: 0; transform: translateY(3px) }
    to { opacity: 1; transform: translateY(0) }
  }
  .table-scroll { overflow: auto; max-width: 100%; border: 1px solid var(--border); border-radius: 6px }
  .case-table { width: 100%; border-collapse: collapse; font-size: .875rem; font-variant-numeric: tabular-nums }
  .case-table th, .case-table td { text-align: start; padding: .5rem .65rem; max-width: 20ch; overflow-wrap: break-word }
  .case-table th { white-space: nowrap; background: var(--raised); font-weight: 650 }
  .case-table tr + tr td, .case-table tbody tr:first-child td { border-top: 1px solid var(--border) }
  .case-table .relation-link, .case-table .relation-label {
    display: block; max-width: 20ch; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .case-table .relation-link {
    padding: 0; border: 0; border-radius: 0; background: transparent; color: var(--accent);
    text-align: start; text-decoration: underline; text-underline-offset: .18em;
  }
  .case-table .relation-link:not(:disabled):hover { text-decoration-thickness: 2px }
  .case-table .row-actions { max-width: none; width: 1%; white-space: nowrap; text-align: end }
  .row-action-buttons { display: flex; justify-content: flex-end; gap: .3rem }
  .row-action-buttons button { display: grid; place-items: center; padding: 0; inline-size: 2rem; block-size: 2rem }
  .row-action-buttons svg { inline-size: 1rem; block-size: 1rem }
  .record-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr)); gap: .75rem }
  .record-field small { margin-inline-start: .2rem }
  .record-relation { display: grid; gap: .5rem; border: 1px solid var(--border); border-radius: 6px; margin: .8rem 0 0 }
  .record-fields > .record-relation { grid-column: 1 / -1 }
  .record-relation legend { padding-inline: .35rem; font-size: .875rem }
  .record-details dl { margin: 0; display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 2fr); gap: .4rem .8rem }
  .record-details dt { font-weight: 650; overflow-wrap: anywhere }
  .record-details dd { margin: 0; overflow-wrap: anywhere }
  @container playground (max-width: 760px) {
    .case-layout { grid-template-columns: minmax(0, 1fr); min-height: 0 }
    .case-table th, .case-table td { padding-inline: .25rem }
    .row-action-buttons { gap: .25rem }
    .row-action-buttons button { inline-size: 1.875rem; block-size: 1.875rem }
  }
  :host([mode=compact]) .case-layout { min-height: 0 }
`;
