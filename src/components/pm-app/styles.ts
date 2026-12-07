import { css } from 'lit';

export const pmAppStyles = css`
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
  .add-user-form > .group { margin-top: .7rem }
  .project-member-list { list-style: none; margin: .35rem 0 0; padding: 0 }
  .project-member-list li { display: flex; align-items: center; justify-content: space-between;
    gap: .6rem; padding: .4rem 0; border-bottom: 1px solid var(--border); overflow-wrap: anywhere }
  .project-member-form { margin-top: 1rem }
  .growing-field { flex: 1 1 12rem }
`;
