import { css } from 'lit';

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
  .scenario { background: var(--surface); border: 1px solid var(--border); border-radius: 9px; margin-bottom: .85rem }
  .scenario .tabs { padding-left: .55rem }
  .scenario-info { padding: .65rem .85rem; display: flex; gap: .55rem 1rem; justify-content: space-between; align-items: center; flex-wrap: wrap }
  .scenario-info p { flex: 1 1 34rem; color: var(--muted); font-size: .875rem }
  .scenario-info .docs-link { display: inline-block; max-width: 100% }
  .layout { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, .93fr); gap: .85rem; align-items: start; min-height: 490px; }
  .panel { min-width: 0; border: 1px solid var(--border); border-radius: 9px; background: var(--surface); overflow: hidden }
  .panel-head { background: var(--raised); border-bottom: 1px solid var(--border); padding: .58rem .8rem; display: flex; justify-content: space-between; align-items: center; gap: .5rem; flex-wrap: wrap }
  .panel-head h2 { display: flex; align-items: center; gap: .55rem }
  .panel-head h2 span { color: var(--accent); font-family: var(--p-mono) }
  .body { padding: .76rem .8rem }
  .modal {
    width: min(36rem, calc(100% - 1.5rem)); max-width: none; max-height: calc(100dvh - 1.5rem);
    padding: 0; color: var(--text); background: var(--surface); border: 1px solid var(--border);
    border-radius: 10px; box-shadow: 0 1.2rem 3.5rem rgb(0 0 0 / .32);
    overflow: auto; overscroll-behavior: contain;
  }
  .modal-wide { width: min(49rem, calc(100% - 1.5rem)) }
  .modal::backdrop { background: rgb(10 15 28 / .58) }
  .dialog-head { padding: .85rem 1rem; background: var(--raised); border-bottom: 1px solid var(--border); overflow-wrap: anywhere }
  .dialog-body { padding: 1rem }
  .dialog-body label { display: grid; gap: .26rem; min-width: 0 }
  .dialog-body form > .group { align-items: end; gap: .7rem }
  .dialog-body input, .dialog-body select { max-width: 100% }
  .dialog-actions { margin-top: 1rem; display: flex; justify-content: flex-end; gap: .5rem; flex-wrap: wrap }
  .dialog-error { margin-top: .8rem; overflow-wrap: anywhere }
  .result { margin-bottom: .65rem }
  .tools { margin-top: .85rem; display: flex; align-items: center; justify-content: space-between; gap: .5rem; flex-wrap: wrap }
  .mobile-tabs { display: none; margin-bottom: .6rem }
  :host([mode=compact]) .top-inner { padding: .55rem .75rem }
  :host([mode=compact]) .main { padding: .7rem .75rem }
  :host([mode=compact]) .intro { display: none }
  :host([mode=compact]) .mobile-tabs { display: flex }
  :host([mode=compact]) .layout { grid-template-columns: minmax(0, 1fr) }
  :host([mode=compact]) .panel[data-active=false] { display: none }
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
    .panel[data-active=false] { display: none }
    .runtime { font-size: .73rem }
    @media (prefers-reduced-motion: no-preference) {
      .panel[data-active=true] { animation: tab-enter 180ms ease-out both }
    }
  }
  @container playground (max-width: 400px) {
    .runtime { display: none }
    .scenario .tabs { flex-wrap: wrap; padding-inline: .4rem }
    .scenario .tabs button { flex-shrink: 0; padding-inline: .3rem; font-size: .82rem }
    .main, .top-inner { padding-inline: .5rem }
  }
`;
