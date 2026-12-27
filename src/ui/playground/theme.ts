import { css } from "lit";

const dark = css`
  color-scheme: dark;
  --p-bg: #111522;
  --p-surface: #171d2d;
  --p-raised: #1d2538;
  --p-inset: #101523;
  --p-border: #2b354d;
  --p-text: #e8ecf7;
  --p-muted: #a7b3cd;
  --p-accent: #8de5c4;
  --code-keyword: #c6a9f6;
  --code-string: #a7dbad;
  --code-literal: #f2bf8b;
  --code-type: #82dbd5;
  --code-property: #a9c5ff;
  --p-accent-bg: #1b383b;
  --p-danger: #ff9aab;
  --p-danger-bg: #3a2436;
  --p-focus: #a1aef9;
`;

export const theme = css`
  :host {
    display: block;
    container: playground / inline-size;
    color-scheme: light;
    --p-bg: #f0f3f9;
    --p-surface: #fff;
    --p-raised: #f5f7fc;
    --p-inset: #f3f5fa;
    --p-border: #d7dfed;
    --p-text: #20283a;
    --p-muted: #576680;
    --p-accent: #006a58;
    --p-accent-bg: #daf3eb;
    --p-danger: #aa2948;
    --p-danger-bg: #fae7ec;
    --p-focus: #4157bd;
    --code-keyword: #7038a4;
    --code-string: #237440;
    --code-literal: #96431f;
    --code-type: #006d72;
    --code-property: #29589d;
    --p-font: "Inter", "Segoe UI", system-ui, sans-serif;
    --p-mono: "IBM Plex Mono", "SFMono-Regular", Consolas, monospace;
  }
  :host([theme=dark]) {
    ${dark}
  }
  @media (prefers-color-scheme: dark) {
    :host(:not([theme=light])) {
      ${dark}
    }
  }
  .shell {
    --bg: var(--casl-background, var(--p-bg));
    --surface: var(--casl-surface, var(--p-surface));
    --raised: var(--casl-raised, var(--p-raised));
    --inset: var(--casl-inset, var(--p-inset));
    --border: var(--casl-border, var(--p-border));
    --text: var(--casl-text, var(--p-text));
    --muted: var(--casl-muted, var(--p-muted));
    --accent: var(--casl-accent, var(--p-accent));
    --accent-bg: var(--casl-accent-background, var(--p-accent-bg));
    --danger: var(--casl-danger, var(--p-danger));
    --danger-bg: var(--casl-danger-background, var(--p-danger-bg));
    font: 1rem/1.45 var(--casl-font, var(--p-font));
    background: var(--bg);
    color: var(--text);
  }
`;
