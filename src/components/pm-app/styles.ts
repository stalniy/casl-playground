import { css } from 'lit';

export const pmAppStyles = css`
  .application { container: application / inline-size }
  .application .panel-head svg, .application .project-list-head svg { width: 1rem; height: 1rem; color: var(--accent) }
  .identity { display: flex; justify-content: space-between; gap: .55rem; align-items: center;
    flex-wrap: wrap; padding: .6rem .8rem; border-bottom: 1px solid var(--border) }
  .identity label { display: flex; align-items: center; gap: .5rem; flex-wrap: wrap; min-width: 0 }
  .identity select { max-width: 100% }
  .project-list-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
    gap: .45rem .7rem; padding: .78rem .85rem }
  .project-list-head h3 { font-size: 1.08rem; line-height: 1.25; letter-spacing: -.025em }
  .project-list-head .meta { margin-top: .13rem; font-size: .77rem }
  .project-list-head button { display: inline-flex; align-items: center; gap: .3rem }
`;
