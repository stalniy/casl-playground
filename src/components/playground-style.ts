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
  .runtime { display: inline-flex; align-items: center; gap: .4rem; font-size: .81rem; color: var(--muted) }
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
  .application { container: application / inline-size; overflow: visible }
  .application .panel-head { border-start-start-radius: 8px; border-start-end-radius: 8px }
  .application .panel-head svg { color: var(--accent) }
  .identity { display: flex; justify-content: space-between; gap: .55rem; align-items: center; flex-wrap: wrap;
    padding: .6rem .8rem; border-bottom: 1px solid var(--border) }
  .identity label { display: flex; align-items: center; gap: .5rem; flex-wrap: wrap; min-width: 0; max-width: 100% }
  .identity select { max-width: 100% }

  .project-manager { display: grid; grid-template-columns: minmax(0, 27%) minmax(0, 1fr) }
  .project-manager ::selection { color: var(--accent); background: var(--accent-bg) }
  .application svg { width: 1rem; height: 1rem; flex: none }
  .workspace-navigation { min-width: 0; padding: .58rem .48rem .7rem; background: var(--raised); border-end-start-radius: 8px }
  .workspace-nav-head { display: flex; align-items: center; justify-content: space-between; gap: .25rem;
    margin-bottom: .28rem; padding-inline-start: .4rem }
  .workspace-nav-head h3 { font-size: .79rem; font-weight: 650; color: var(--muted) }
  .workspace-selector { display: none }
  .workspace-links { display: grid; gap: .16rem }
  .workspace-link { display: flex; width: 100%; align-items: center; text-align: start; gap: .4rem;
    min-height: 2rem; padding: .28rem .4rem; border: 0; background: transparent; font-size: .81rem }
  .workspace-link svg { color: var(--muted) }
  .workspace-link:not(:disabled):hover { background: var(--surface) }
  .workspace-link[aria-current=true], .workspace-link[aria-current=true]:hover {
    color: var(--accent); background: var(--accent-bg); font-weight: 650;
  }
  .workspace-link[aria-current=true] svg { color: inherit }
  .workspace-link-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
  .workspace-count { margin-inline-start: auto; font-size: .73rem; font-variant-numeric: tabular-nums }
  .workspace-link:not([aria-current]) .workspace-count { color: var(--muted) }

  .project-content { min-width: 0; padding-bottom: .35rem }
  .workspace-heading, .project-list-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
    gap: .45rem .7rem; padding: .78rem .85rem }
  .workspace-heading { border-bottom: 1px solid var(--border); align-items: flex-start }
  .workspace-heading h3, .project-list-head h3 { font-size: 1.08rem; line-height: 1.25; letter-spacing: -.025em; overflow-wrap: anywhere }
  .project-list-head h4 { margin: 0; font-size: .9rem }
  .project-list-head .meta, .workspace-heading .meta { margin-top: .13rem; font-size: .77rem }
  .workspace-actions, .project-actions { display: flex; align-items: center; gap: .18rem }
  .workspace-actions { flex-wrap: wrap }
  .app-action { display: inline-flex; align-items: center; justify-content: center; gap: .32rem;
    min-height: 1.875rem; padding: .22rem .48rem; font-size: .78rem; white-space: nowrap }
  .app-action.icon-action { width: 1.875rem; padding: 0; border-color: transparent; background: transparent }
  .app-action.icon-action:not(:disabled):hover { background: var(--raised); border-color: var(--border) }
  .workspace-nav-head .app-action:not(:disabled):hover { background: var(--surface) }
  .app-action:disabled { color: var(--muted); opacity: .8 }
  .app-action.primary:disabled { color: var(--muted); background: var(--raised); border-color: var(--border) }
  .button-tip { display: inline-flex; position: relative; border-radius: 6px }
  .button-tip[data-tooltip]::after {
    content: attr(data-tooltip); display: none; position: absolute; z-index: 2;
    inset-block-start: calc(100% + .28rem); inset-inline-end: 0; width: max-content; max-width: 12rem;
    padding: .4rem .55rem; border-radius: 5px; background: var(--text); color: var(--surface);
    font-size: .75rem; line-height: 1.4; pointer-events: none;
  }
  .button-tip[data-tooltip]:is(:hover, :focus-visible)::after { display: block }
  .workspace-nav-head .button-tip[data-tooltip]::after { inset-inline: 0 auto }

  .project-table { width: 100%; table-layout: fixed; border-spacing: 0; text-align: start; font-size: .8rem }
  .project-table :is(th, td) { text-align: start; padding: .35rem .2rem; vertical-align: middle;
    border-bottom: 1px solid var(--border) }
  .project-table :is(th, td):first-child { padding-inline-start: .85rem }
  .project-table :is(th, td):last-child { padding-inline-end: .7rem }
  .project-table thead th { color: var(--muted); font-size: .73rem; font-weight: 600; background: var(--raised);
    border-top: 1px solid var(--border) }
  .project-table thead th:nth-child(2) { width: 5rem }
  .project-table thead th:last-child { width: 4.85rem }
  .project-table.with-members thead th:last-child { width: 11rem }
  .project-table tbody tr:last-child > * { border-bottom-color: transparent }
  .project-table tbody tr:hover { background: color-mix(in srgb, var(--raised) 70%, var(--surface)) }
  .project-table tbody tr.chosen { background: color-mix(in srgb, var(--accent-bg) 48%, var(--surface)) }
  .project-name { border: 0; background: transparent; padding: .16rem 0; text-align: start; font-size: .82rem;
    font-weight: 650; line-height: 1.3; overflow-wrap: anywhere }
  .project-name:hover, .project-name[aria-pressed=true] { color: var(--accent) }
  .project-workspace { display: block; font-size: .74rem; font-weight: 400; overflow-wrap: anywhere }
  .project-status { display: inline-flex; align-items: center; gap: .3rem; text-transform: capitalize; color: var(--muted) }
  .project-status::before { content: ''; width: .36rem; height: .36rem; flex: none; border-radius: 50%; background: currentColor }
  .project-status[data-status=active] { color: var(--accent) }
  .project-status[data-status=planning]::before { background: var(--code-literal) }
  .project-status[data-status=archived]::before { background: transparent; border: 1px solid currentColor }
  .project-list-state { border-top: 1px solid var(--border); padding: 1.05rem .85rem; font-size: .82rem;
    color: var(--muted); overflow-wrap: anywhere }
  div.project-list-state { display: flex; align-items: center; gap: .55rem; color: var(--danger) }

  @container application (max-width: 30rem) {
    .project-manager { grid-template-columns: minmax(0, 1fr) }
    .workspace-navigation { padding: .52rem .85rem; border: 0; border-radius: 0; border-bottom: 1px solid var(--border) }
    .workspace-nav-head { padding: 0; margin: 0; gap: .45rem; justify-content: flex-start }
    .workspace-nav-head h3, .workspace-links { display: none }
    .workspace-selector { display: block; flex: 1; width: 100%; font-size: .81rem }
    .workspace-nav-head .button-tip[data-tooltip]::after { inset-inline: auto 0 }
  }
  @container application (max-width: 22rem) {
    .workspace-actions .button-tip[data-tooltip]:first-child::after { inset-inline: 0 auto }
    .project-table.with-members thead th:nth-child(2) { width: 4.25rem }
    .project-table.with-members thead th:last-child { width: 9.65rem }
    .project-members-action svg { display: none }
  }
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
  .add-user-form > .group { margin-top: .7rem }
  .dialog-body input, .dialog-body select { max-width: 100% }
  .dialog-actions { margin-top: 1rem; display: flex; justify-content: flex-end; gap: .5rem; flex-wrap: wrap }
  .dialog-error { margin-top: .8rem; overflow-wrap: anywhere }
  .project-member-list { list-style: none; margin: .35rem 0 0; padding: 0 }
  .project-member-list li { display: flex; align-items: center; justify-content: space-between;
    gap: .6rem; padding: .4rem 0; border-bottom: 1px solid var(--border); overflow-wrap: anywhere }
  .project-member-form { margin-top: 1rem }
  .growing-field { flex: 1 1 12rem }
  .authorize .body { padding-bottom: .9rem; resize: vertical; overflow: auto; min-height: 13rem; height: 25rem; max-height: 52rem }
  .authorization-summary { padding: .63rem; background: var(--raised); border: 1px solid var(--border); border-radius: 7px; margin-bottom: .65rem }
  .authorization-summary .meta { margin-top: .35rem; overflow-wrap: anywhere }
  .code-heading { justify-content: space-between; margin-bottom: .5rem }
  .policy-feedback { margin-top: .5rem }
  .policy-feedback { overflow-wrap: anywhere }
  .code-details { margin-top: .65rem }
  summary { cursor: pointer; font-size: .88rem; font-weight: 600 }
  .network { grid-column: 1 / -1 }
  .request-grid { display: grid; grid-template-columns: minmax(15rem, 1fr) minmax(0, 1.35fr) }
  .request-list { max-height: 19rem; overflow: auto; }
  .request-row { cursor: pointer; display: grid; grid-template-columns: 3.65rem minmax(0, 1fr) 2.6rem 4.65rem; gap: .4rem; align-items: center;
    width: 100%; text-align: left; border: 0; border-radius: 0; border-bottom: 1px solid var(--border); padding: .43rem .62rem;
    font: .78rem var(--casl-mono, var(--p-mono)) }
  .request-row span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
  .request-row[aria-pressed=true] { background: var(--raised); box-shadow: inset 3px 0 var(--accent) }
  .request-row:hover { background: var(--raised) }
  .request-row .ok { color: var(--accent) }
  .request-row .failed { color: var(--danger) }
  .request-row time { text-align: right; color: var(--muted) }
  .request-detail { min-width: 0; border-left: 1px solid var(--border); min-height: 10rem }
  .request-detail h3 { overflow-wrap: anywhere }
  .request-detail pre { max-height: 17rem }
  .detail-part + .detail-part { margin-top: .72rem }
  .execution-trace { list-style: none; margin: 0 0 0 .28rem; padding: 0 0 0 .95rem; border-inline-start: 1px solid var(--border) }
  .execution-trace li { position: relative; padding: 0 0 1rem; min-width: 0 }
  .execution-trace li:last-child { padding-bottom: 0 }
  .execution-trace li::before {
    content: ''; position: absolute; inset-inline-start: -1.2rem; top: .44rem;
    width: .43rem; height: .43rem; border-radius: 50%; background: var(--muted);
  }
  .execution-trace li[data-step=check]::before, .execution-trace li[data-step=response]::before { background: var(--accent) }
  .trace-step-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: .45rem }
  .trace-bindings, .trace-note, .trace-details { margin-top: .4rem; overflow-wrap: anywhere }
  .trace-bindings { color: var(--muted); font-size: .8125rem }
  .trace-bindings code { margin-inline-start: .45rem }
  .execution-trace pre { margin-top: .38rem; max-height: 13rem }

  .composer .path { flex: 1 1 15rem }
  .composer textarea { display: block; width: 100%; min-height: 4.25rem; resize: vertical; font-family: var(--p-mono) }
  .composer .payload { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr)); gap: .5rem; margin-block: .6rem }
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
    .authorize .body { resize: none; height: auto; max-height: none }
    .request-grid { grid-template-columns: minmax(0, 1fr) }
    .request-detail { border-left: 0; border-top: 1px solid var(--border) }
    .runtime { font-size: .73rem }
    @media (prefers-reduced-motion: no-preference) {
      .panel[data-active=true] { animation: tab-enter 180ms ease-out both }
    }
  }
  @container playground (max-width: 400px) {
    .runtime { display: none }
    .scenario .tabs { flex-wrap: wrap; padding-inline: .4rem }
    .scenario .tabs button { flex-shrink: 0; padding-inline: .3rem; font-size: .82rem }
    .request-row { grid-template-columns: 3rem minmax(0,1fr) 2rem 3.1rem }
    .main, .top-inner { padding-inline: .5rem }
  }
`;
