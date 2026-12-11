import { css } from "lit";

export const playgroundStyle = css`
  .shell { min-height: 100dvh }
  :host([mode=compact]) .shell { min-height: auto; border: 1px solid var(--border); border-radius: 10px; overflow: clip }
  .topbar { position: sticky; inset-block-start: 0; z-index: 3; background: var(--surface); border-bottom: 1px solid var(--border) }
  .top-inner, .main { max-width: 1480px; margin-inline: auto; }
  .top-inner { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .7rem; padding: .85rem 1.5rem }
  .brand-group { display: flex; align-items: center; gap: .7rem; min-width: 0 }
  .brand { display: flex; align-items: center; gap: .68rem; flex: none }
  .mark { width: 2.2rem; height: 2.2rem; flex: none }
  .brand strong { font-size: .98rem; letter-spacing: -.02em }
  .feedback-link { display: grid; place-items: center; flex: none; width: 2.25rem; height: 2.25rem; padding: 0; background: var(--raised) }
  .feedback-link svg { width: 1.125rem; height: 1.125rem }
  .top-actions { margin-inline-start: auto; justify-content: flex-end }
  .examples-link, .docs-link { color: var(--accent); font-size: .875rem; text-underline-offset: .18em }
  .examples-link { padding: .38rem .25rem }
  .examples-link:hover, .docs-link:hover { color: var(--text) }
  .panel-head .docs-link, .trace-step-head .docs-link { display: inline-flex; align-items: center; min-height: 1.5rem }
  .runtime { display: inline-flex; align-items: center; gap: .4rem; font-size: .81rem; color: var(--muted); cursor: help; }
  .runtime::before { content: ''; width: .43rem; height: .43rem; border-radius: 50%; background: currentColor }
  .runtime[data-state=ready] { color: var(--accent) }
  .runtime[data-state=error] { color: var(--danger) }
  .main { padding: 1.4rem 1.5rem 1.75rem }
  .intro { margin-bottom: 1rem; display: flex; align-items: end; justify-content: space-between; gap: 1rem; flex-wrap: wrap }
  h1 { font-size: clamp(1.42rem, 3cqi, 2.15rem); letter-spacing: -.045em; line-height: 1.13 }
  .intro p { color: var(--muted); margin-top: .48rem; font-size: .95rem }
  .layout { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, .93fr); gap: .85rem; align-items: start; min-height: 490px; }
  .settings-slot { min-width: 0 }
  .settings-slot > :is(casl-authorization, casl-schema-seeds) { display: block }
  .settings-tabs { display: flex; gap: .3rem; padding: .3rem; margin-bottom: .45rem; border: 1px solid var(--border); border-radius: 8px; background: var(--raised) }
  .settings-tabs button { flex: 1; border-color: transparent; background: transparent }
  .settings-tabs button[aria-selected=true] { background: var(--surface); border-color: var(--border); color: var(--accent) }
  .result { margin-bottom: .65rem }
  .tools { margin-top: .85rem; display: flex; align-items: center; justify-content: space-between; gap: .5rem; flex-wrap: wrap }
  .mobile-tabs { display: none; margin-bottom: .6rem }
  :host([mode=compact]) .top-inner { padding: .55rem .75rem }
  :host([mode=compact]) .main { padding: .7rem .75rem }
  :host([mode=compact]) .intro { display: none }
  :host([mode=compact]) .mobile-tabs { display: flex }
  :host([mode=compact]) .layout { grid-template-columns: minmax(0, 1fr) }
  :host([mode=compact]) casl-dynamic-app[data-active=false] { display: none }
  :host([mode=compact]) .settings-slot[data-active=false] { display: none }
  @media (prefers-reduced-motion: no-preference) {
    .modal[open] { animation: tab-enter 140ms ease-out both }
    .tab-enter, :host([mode=compact]) .panel[data-active=true] {
      animation: tab-enter 180ms ease-out both;
    }
  }
  @keyframes tab-enter {
    from { opacity: .35; transform: translateY(3px) }
    to { opacity: 1; transform: translateY(0) }
  }
  @container playground (max-width: 760px) {
      .top-inner { padding: .65rem .8rem }
    .main { padding: .9rem .8rem }
    .mobile-tabs { display: flex }
    .layout { grid-template-columns: minmax(0, 1fr) }
    casl-dynamic-app[data-active=false] { display: none }
    .settings-slot[data-active=false] { display: none }
    .runtime { font-size: .73rem }
    @media (prefers-reduced-motion: no-preference) {
      .panel[data-active=true] { animation: tab-enter 180ms ease-out both }
    }
  }
  @container playground (max-width: 400px) {
    .runtime { display: none }
    .main, .top-inner { padding-inline: .5rem }
  }
`;
