import { css } from 'lit';

export const playgroundStyle = css`
  .shell { min-height: 100dvh }
  :host([mode=compact]) .shell { min-height: auto; border: 1px solid var(--border); border-radius: 10px; overflow: hidden }
  .topbar { background: var(--surface); border-bottom: 1px solid var(--border); }
  .top-inner, .main { max-width: 1480px; margin-inline: auto; }
  .top-inner { display: flex; align-items: center; justify-content: space-between; gap: .7rem; padding: .85rem 1.5rem }
  .brand { display: flex; align-items: center; gap: .68rem; min-width: 0 }
  .mark { display: grid; place-items: center; width: 2.2rem; height: 2.2rem; border-radius: 8px; background: var(--accent-bg); color: var(--accent); flex: none; font: bold .92rem var(--p-mono) }
  .brand strong { font-size: .98rem; letter-spacing: -.02em }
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
  .scenario-info p { color: var(--muted); font-size: .875rem }
  .layout { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, .93fr); gap: .85rem; align-items: start }
  .panel { min-width: 0; border: 1px solid var(--border); border-radius: 9px; background: var(--surface); overflow: hidden }
  .panel-head { background: var(--raised); border-bottom: 1px solid var(--border); padding: .58rem .8rem; display: flex; justify-content: space-between; align-items: center; gap: .5rem; flex-wrap: wrap }
  .panel-head h2 { display: flex; align-items: center; gap: .55rem }
  .panel-head h2 span { color: var(--accent); font-family: var(--p-mono) }
  .body { padding: .76rem .8rem }
  .identity { display: flex; justify-content: space-between; gap: .6rem; align-items: center; flex-wrap: wrap;
    background: var(--raised); border: 1px solid var(--border); border-radius: 7px; padding: .54rem .63rem }
  .identity label { display: flex; align-items: center; gap: .5rem; flex-wrap: wrap }
  .section-head { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: .45rem; padding: .87rem 0 .45rem }
  .section-head h3 { display: flex; align-items: center; gap: .45rem }
  .workspace-list, .project-list { list-style: none; margin: 0; padding: 0 }
  .workspace-list { display: grid; gap: .55rem }
  .workspace-group, .workspace-empty-list { border: 1px solid var(--border); border-radius: 7px; overflow: hidden }
  .workspace-header { background: var(--raised) }
  .workspace-header h4 { margin: 0; font-size: .9rem; font-weight: 650 }
  .project-list { border-top: 1px solid var(--border); margin-inline-start: .72rem; border-inline-start: 1px solid var(--border) }
  .project-row { padding-inline-start: .7rem }
  .workspace-empty { padding: .5rem .75rem; border-top: 1px solid var(--border) }
  .record { padding: .54rem .58rem; display: flex; justify-content: space-between; align-items: center; gap: .32rem .65rem; flex-wrap: wrap }
  .record + .record { border-top: 1px solid var(--border) }
  .record.chosen { background: color-mix(in srgb, var(--accent) 10%, var(--raised)) }
  .record-title { min-width: 0; display: grid; gap: .15rem }
  .record-title button { border: 0; font-weight: 650; color: var(--text); padding: 0; background: transparent; text-align: left; overflow-wrap: anywhere }
  .record-title button:hover { color: var(--accent) }
  .record-title small { overflow-wrap: anywhere }
  .record .group { gap: .3rem }
  .button-tip { display: inline-flex }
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
    .request-row { grid-template-columns: 3rem minmax(0,1fr) 2rem 3.1rem }
    .main, .top-inner { padding-inline: .5rem }
  }
`;
