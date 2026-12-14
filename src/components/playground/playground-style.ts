import { css } from "lit";

export const playgroundStyle = css`
  .shell {
    min-height: 100dvh
  }
  :host([mode=compact]) .shell {
    min-height: auto;
    border: 1px solid var(--border);
    border-radius: 10px;
    overflow: clip
  }
  .main {
    max-width: 1480px;
    margin-inline: auto;
  }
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
  .main {
    padding: 1.4rem 1.5rem 1.75rem
  }
  .intro {
    margin-bottom: 1rem;
    display: flex;
    align-items: end;
    justify-content: space-between;
    gap: 1rem;
    flex-wrap: wrap
  }
  h1 {
    font-size: clamp(1.42rem, 3cqi, 2.15rem);
    letter-spacing: -.045em;
    line-height: 1.13
  }
  .intro p {
    color: var(--muted);
    margin-top: .48rem;
    font-size: .95rem
  }
  .layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, .93fr);
    gap: .85rem;
    align-items: start;
    min-height: 490px;
  }
  .settings-slot {
    min-width: 0
  }
  .result {
    margin-bottom: .65rem
  }
  .tools {
    margin-top: .85rem;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: .5rem;
    flex-wrap: wrap
  }
  .mobile-tabs {
    display: none;
    margin-bottom: .6rem
  }
  :host([mode=compact]) casl-playground-header::part(inner) {
    padding: .55rem .75rem
  }
  :host([mode=compact]) .main {
    padding: .7rem .75rem
  }
  :host([mode=compact]) .intro {
    display: none
  }
  :host([mode=compact]) .mobile-tabs {
    display: block
  }
  :host([mode=compact]) .layout {
    grid-template-columns: minmax(0, 1fr)
  }
  :host([mode=compact]) :is(casl-dynamic-app, casl-request-inspector)[data-active=false] {
    display: none
  }
  :host([mode=compact]) .settings-slot[data-active=false] {
    display: none
  }
  @media (prefers-reduced-motion: no-preference) {
    .modal[open] {
      animation: tab-enter 140ms ease-out both
    }
    .tab-enter,
    .settings-slot > casl-tabs > [data-active=true],
    :host([mode=compact]) .panel[data-active=true],
    :host([mode=compact]) :is(casl-dynamic-app, casl-request-inspector)[data-active=true] {
      animation: tab-enter 180ms ease-out both;
    }
  }
  @keyframes tab-enter {
    from {
      opacity: .35;
      transform: translateY(3px)
    }
    to {
      opacity: 1;
      transform: translateY(0)
    }
  }
  @container playground (max-width: 760px) {
    .main {
      padding: .9rem .8rem
    }
    .mobile-tabs {
      display: block
    }
    .layout {
      grid-template-columns: minmax(0, 1fr)
    }
    :is(casl-dynamic-app, casl-request-inspector)[data-active=false] {
      display: none
    }
    .settings-slot[data-active=false] {
      display: none
    }
    @media (prefers-reduced-motion: no-preference) {
      .panel[data-active=true], :is(casl-dynamic-app, casl-request-inspector)[data-active=true] {
        animation: tab-enter 180ms ease-out both
      }
    }
  }
  @container playground (max-width: 400px) {
    .main {
      padding-inline: .5rem
    }
  }
`;
