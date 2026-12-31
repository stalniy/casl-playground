import { css } from "lit";

export const playgroundStyle = css`
  .shell {
    min-height: 100dvh;
    background: var(--bg)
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
    align-content: start;
    min-height: 490px;
  }
  .area {
    display: grid;
    min-width: 0
  }
  .area:has(> slot[name=inspector]) {
    grid-column: 1 / -1
  }
  @container playground (width > 760px) {
    :host([mode=full]) .layout {
      --inspector-heading-space: 3rem;
      --workspace-height: max(400px, 100dvh - var(--workspace-offset, 0px) - .85rem - var(--inspector-heading-space));
      grid-template-rows: var(--workspace-height) auto;
    }
  }
  .session-note {
    margin-block-start: .85rem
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
  :host([mode=compact]) .area[data-active=false] {
    display: none
  }
  @media (prefers-reduced-motion: no-preference) {
    :host([mode=compact]) .area[data-active=true] {
      animation: tab-enter 180ms ease-out both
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
    .area[data-active=false] {
      display: none
    }
    @media (prefers-reduced-motion: no-preference) {
      .area[data-active=true] {
        animation: tab-enter 180ms ease-out both
      }
    }
  }
  @container playground (max-width: 400px) {
    .main, :host([mode=compact]) casl-playground-header::part(inner) {
      padding-inline: .5rem
    }
  }
`;
