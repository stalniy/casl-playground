import { css } from "lit";

export const sharedStyles = css`
  *, *::before, *::after {
    box-sizing: border-box
  }
  h1, h2, h3, p {
    margin: 0
  }
  h2 {
    font-size: 1.05rem
  }
  h3 {
    font-size: .93rem
  }
  small, .meta {
    color: var(--muted);
    font-size: .8125rem
  }
  code, pre, .mono {
    font-family: var(--casl-mono, var(--p-mono))
  }
  button, select, input, textarea {
    font: inherit;
    color: inherit;
    min-width: 0
  }
  button, select, input, textarea, .header-link {
    background: var(--surface);
    border-radius: 6px;
    padding: .38rem .63rem;
    font-size: .875rem;
  }
  button, select {
    cursor: pointer
  }
  button {
    border: none;
  }
  .btn, select, input, textarea, .header-link {
    border: 1px solid var(--border);
  }
  .header-link {
    color: inherit;
    text-decoration: none
  }
  button:not(:disabled):hover, select:hover, .header-link:hover {
    border-color: var(--accent)
  }
  button:disabled {
    cursor: not-allowed;
    color: var(--muted);
    opacity: .66
  }
  :focus-visible {
    outline: 2px solid var(--casl-focus, var(--p-focus));
    outline-offset: 2px
  }
  select {
    appearance: none;
    padding-inline-end: 1.65rem;
    background-image: linear-gradient(45deg, transparent 50%, currentColor 50%), linear-gradient(135deg, currentColor 50%, transparent 50%);
    background-position: calc(100% - 13px) 51%, calc(100% - 9px) 51%;
    background-size: 4px 4px;
    background-repeat: no-repeat;
  }
  button.primary {
    color: var(--accent);
    background: var(--accent-bg);
    border-color: color-mix(in srgb, var(--accent) 35%, var(--border));
    font-weight: 650
  }
  button.danger, .error {
    color: var(--danger)
  }
  .error {
    border: 1px solid var(--danger);
    background: var(--danger-bg);
    border-radius: 6px;
    padding: .65rem .8rem
  }
  label {
    font-size: .875rem
  }
  pre {
    background: var(--inset);
    border: 1px solid var(--border);
    border-radius: 6px;
    margin: .55rem 0 0;
    padding: .75rem;
    overflow: auto;
    font-size: .8125rem;
    tab-size: 2;
    line-height: 1.6;
    max-height: 22rem;
  }
  .token-keyword {
    color: var(--code-keyword)
  }
  .token-string {
    color: var(--code-string)
  }
  .token-literal {
    color: var(--code-literal)
  }
  .token-comment {
    color: var(--muted);
    font-style: italic
  }
  .token-type {
    color: var(--code-type)
  }
  .token-property {
    color: var(--code-property)
  }
  .token-punctuation {
    color: var(--muted)
  }
  .group {
    display: flex;
    gap: .45rem;
    align-items: center;
    flex-wrap: wrap
  }
  .pill {
    font: .75rem/1.35 var(--casl-mono, var(--p-mono));
    background: var(--raised);
    border: 1px solid var(--border);
    border-radius: 5px;
    padding: .19rem .38rem;
    white-space: nowrap;
    color: var(--muted)
  }
  .pill.good {
    color: var(--accent);
    background: var(--accent-bg);
    border-color: transparent
  }
  .pill.bad {
    color: var(--danger);
    background: var(--danger-bg);
    border-color: transparent
  }
  .empty {
    color: var(--muted);
    font-size: .9rem;
    padding: 1.3rem .85rem
  }
  .tabs {
    display: flex;
    overflow: auto;
    gap: .2rem;
    padding: .45rem .65rem 0;
    border-bottom: 1px solid var(--border)
  }
  .tabs button {
    border: 0;
    background: transparent;
    color: var(--muted);
    border-radius: 5px 5px 0 0;
    border-bottom: 2px solid transparent;
    white-space: nowrap;
    padding: .52rem .7rem
  }
  .tabs button[aria-pressed=true] {
    border-bottom-color: var(--accent);
    color: var(--accent);
    background: var(--raised);
    font-weight: 650
  }
`;

export const panelStyles = css`
  .panel {
    min-width: 0;
    border: 1px solid var(--border);
    border-radius: 9px;
    background: var(--surface);
    overflow: hidden
  }
  .panel-head {
    background: var(--raised);
    border-bottom: 1px solid var(--border);
    padding: .58rem .8rem;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: .5rem;
    flex-wrap: wrap
  }
  .panel-head h2 {
    display: flex;
    align-items: center;
    gap: .55rem
  }
  .panel-head h2 span {
    color: var(--accent);
    font-family: var(--p-mono)
  }
  .body {
    padding: .76rem .8rem
  }
`;

export const dialogStyles = css`
  .modal {
    width: min(36rem, calc(100% - 1.5rem));
    max-width: none;
    max-height: calc(100dvh - 1.5rem);
    padding: 0;
    color: var(--text);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 10px;
    box-shadow: 0 1.2rem 3.5rem rgb(0 0 0 / .32);
    overflow: auto;
    overscroll-behavior: contain;
  }
  .modal-wide {
    width: min(49rem, calc(100% - 1.5rem))
  }
  .modal::backdrop {
    background: rgb(10 15 28 / .58)
  }
  .dialog-head {
    padding: .85rem 1rem;
    background: var(--raised);
    border-bottom: 1px solid var(--border);
    overflow-wrap: anywhere
  }
  .dialog-body {
    padding: 1rem
  }
  .dialog-body label {
    display: grid;
    gap: .26rem;
    min-width: 0
  }
  .dialog-body form > .group {
    align-items: end;
    gap: .7rem
  }
  .dialog-body input, .dialog-body select {
    max-width: 100%
  }
  .dialog-actions {
    margin-top: 1rem;
    display: flex;
    justify-content: flex-end;
    gap: .5rem;
    flex-wrap: wrap
  }
  .dialog-error {
    margin-top: .8rem;
    overflow-wrap: anywhere
  }
`;
