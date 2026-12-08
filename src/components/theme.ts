import { css } from 'lit';

const dark = css`
  color-scheme: dark;
  --p-bg: #111522; --p-surface: #171d2d; --p-raised: #1d2538; --p-inset: #101523;
  --p-border: #2b354d; --p-text: #e8ecf7; --p-muted: #a7b3cd; --p-accent: #8de5c4;
  --code-keyword: #c6a9f6; --code-string: #a7dbad; --code-literal: #f2bf8b;
  --code-type: #82dbd5; --code-property: #a9c5ff;
  --code-cursor: #fff;
  --p-accent-bg: #1b383b; --p-danger: #ff9aab; --p-danger-bg: #3a2436; --p-focus: #a1aef9;
`;

export const theme = css`
  :host {
    display: block; container: playground / inline-size;
    color-scheme: light;
    --p-bg: #f0f3f9; --p-surface: #fff; --p-raised: #f5f7fc; --p-inset: #f3f5fa;
    --p-border: #d7dfed; --p-text: #20283a; --p-muted: #576680; --p-accent: #006a58;
    --p-accent-bg: #daf3eb; --p-danger: #aa2948; --p-danger-bg: #fae7ec; --p-focus: #4157bd;
    --code-keyword: #7038a4; --code-string: #237440; --code-literal: #96431f;
    --code-type: #006d72; --code-property: #29589d;
    --p-font: "Inter", "Segoe UI", system-ui, sans-serif;
    --p-mono: "IBM Plex Mono", "SFMono-Regular", Consolas, monospace;
  }
  :host([theme=dark]) { ${dark} }
  @media (prefers-color-scheme: dark) { :host(:not([theme=light])) { ${dark} } }
  *, *::before, *::after { box-sizing: border-box }
  .shell {
    --bg: var(--casl-background, var(--p-bg)); --surface: var(--casl-surface, var(--p-surface));
    --raised: var(--casl-raised, var(--p-raised)); --inset: var(--casl-inset, var(--p-inset));
    --border: var(--casl-border, var(--p-border)); --text: var(--casl-text, var(--p-text));
    --muted: var(--casl-muted, var(--p-muted)); --accent: var(--casl-accent, var(--p-accent));
    --accent-bg: var(--casl-accent-background, var(--p-accent-bg));
    --danger: var(--casl-danger, var(--p-danger)); --danger-bg: var(--casl-danger-background, var(--p-danger-bg));
    font: 1rem/1.45 var(--casl-font, var(--p-font)); background: var(--bg); color: var(--text);
  }
  h1, h2, h3, p { margin: 0 }
  h2 { font-size: 1.05rem }
  h3 { font-size: .93rem }
  small, .meta { color: var(--muted); font-size: .8125rem }
  code, pre, .mono { font-family: var(--casl-mono, var(--p-mono)) }
  button, select, input, textarea { font: inherit; color: inherit; min-width: 0 }
  button, select, input, textarea, .header-link {
    background: var(--surface); border: 1px solid var(--border); border-radius: 6px; padding: .38rem .63rem;
    font-size: .875rem;
  }
  button, select { cursor: pointer }
  .header-link { color: inherit; text-decoration: none }
  button:not(:disabled):hover, select:hover, .header-link:hover { border-color: var(--accent) }
  button:disabled { cursor: not-allowed; color: var(--muted); opacity: .66 }
  :focus-visible { outline: 2px solid var(--casl-focus, var(--p-focus)); outline-offset: 2px }
  select {
    appearance: none; padding-inline-end: 1.65rem;
    background-image: linear-gradient(45deg, transparent 50%, currentColor 50%), linear-gradient(135deg, currentColor 50%, transparent 50%);
    background-position: calc(100% - 13px) 51%, calc(100% - 9px) 51%;
    background-size: 4px 4px; background-repeat: no-repeat;
  }
  button.primary { color: var(--accent); background: var(--accent-bg); border-color: color-mix(in srgb, var(--accent) 35%, var(--border)); font-weight: 650 }
  button.danger, .error { color: var(--danger) }
  .error { border: 1px solid var(--danger); background: var(--danger-bg); border-radius: 6px; padding: .65rem .8rem }
  label { font-size: .875rem }
  pre {
    background: var(--inset); border: 1px solid var(--border); border-radius: 6px;
    margin: .55rem 0 0; padding: .75rem; overflow: auto; font-size: .8125rem;
    tab-size: 2; line-height: 1.6; max-height: 22rem;
  }
  .token-keyword { color: var(--code-keyword) }
  .token-string { color: var(--code-string) }
  .token-literal { color: var(--code-literal) }
  .token-comment { color: var(--muted); font-style: italic }
  .token-type { color: var(--code-type) }
  .token-property { color: var(--code-property) }
  .token-punctuation { color: var(--muted) }
  .group { display: flex; gap: .45rem; align-items: center; flex-wrap: wrap }
  .group.space-between { justify-content: space-between; }
  .pill { font: .75rem/1.35 var(--casl-mono, var(--p-mono)); background: var(--raised); border: 1px solid var(--border);
    border-radius: 5px; padding: .19rem .38rem; white-space: nowrap; color: var(--muted) }
  .pill.good { color: var(--accent); background: var(--accent-bg); border-color: transparent }
  .pill.bad { color: var(--danger); background: var(--danger-bg); border-color: transparent }
  .empty { color: var(--muted); font-size: .9rem; padding: 1.3rem .85rem }
  .tabs { display: flex; overflow: auto; gap: .2rem; padding: .45rem .65rem 0; border-bottom: 1px solid var(--border) }
  .tabs button { border: 0; background: transparent; color: var(--muted); border-radius: 5px 5px 0 0;
    border-bottom: 2px solid transparent; white-space: nowrap; padding: .52rem .7rem }
  .tabs button[aria-pressed=true] { border-bottom-color: var(--accent); color: var(--accent); background: var(--raised); font-weight: 650 }
`;
