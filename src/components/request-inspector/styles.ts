import { css } from "lit";

export const requestInspectorStyles = css`
  :host {
    display: block;
    min-width: 0;
    grid-column: 1 / -1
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
  .request-grid {
    display: grid;
    grid-template-columns: minmax(15rem, 1fr) minmax(0, 1.35fr)
  }
  .request-list {
    max-height: 19rem;
    overflow: auto;
  }
  .request-row {
    cursor: pointer;
    display: grid;
    grid-template-columns: 3.65rem minmax(0, 1fr) 2.6rem 4.65rem;
    gap: .4rem;
    align-items: center;
    width: 100%;
    text-align: left;
    border: 0;
    border-radius: 0;
    border-bottom: 1px solid var(--border);
    padding: .43rem .62rem;
    font: .78rem var(--casl-mono, var(--p-mono))
  }
  .request-row span {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis
  }
  .request-row[aria-pressed=true] {
    background: var(--raised);
    box-shadow: inset 3px 0 var(--accent)
  }
  .request-row:hover {
    background: var(--raised)
  }
  .request-row .ok {
    color: var(--accent)
  }
  .request-row .failed {
    color: var(--danger)
  }
  .request-row time {
    text-align: right;
    color: var(--muted)
  }
  .request-detail {
    min-width: 0;
    border-left: 1px solid var(--border);
    min-height: 10rem
  }
  .request-detail h3 {
    overflow-wrap: anywhere
  }
  .request-detail pre {
    max-height: 17rem
  }
  .detail-part + .detail-part {
    margin-top: .72rem
  }
  .execution-trace {
    list-style: none;
    margin: 0 0 0 .28rem;
    padding: 0 0 0 .95rem;
    border-inline-start: 1px solid var(--border)
  }
  .execution-trace li {
    position: relative;
    padding: 0 0 1rem;
    min-width: 0
  }
  .execution-trace li:last-child {
    padding-bottom: 0
  }
  .execution-trace li::before {
    content: '';
    position: absolute;
    inset-inline-start: -1.2rem;
    top: .44rem;
    width: .43rem;
    height: .43rem;
    border-radius: 50%;
    background: var(--muted);
  }
  .execution-trace li[data-step=check]::before, .execution-trace li[data-step=response]::before {
    background: var(--accent)
  }
  .execution-trace li[data-purpose=ui-permission]::before {
    background: var(--muted)
  }
  .ui-permission-step {
    margin-top: .75rem
  }
  .trace-step-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: .45rem
  }
  .trace-bindings, .trace-note, .trace-details {
    margin-top: .4rem;
    overflow-wrap: anywhere
  }
  .trace-bindings {
    color: var(--muted);
    font-size: .8125rem
  }
  .trace-bindings code {
    margin-inline-start: .45rem
  }
  .execution-trace pre {
    margin-top: .38rem;
    max-height: 13rem
  }
  .composer .path {
    flex: 1 1 15rem
  }
  .composer textarea {
    display: block;
    width: 100%;
    min-height: 4.25rem;
    resize: vertical;
    font-family: var(--p-mono)
  }
  .composer .payload {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
    gap: .5rem;
    margin-block: .6rem
  }
  @container playground (max-width: 760px) {
    .request-grid {
      grid-template-columns: minmax(0, 1fr)
    }
    .request-detail {
      border-left: 0;
      border-top: 1px solid var(--border)
    }
  }
  @container playground (max-width: 400px) {
    .request-row {
      grid-template-columns: 3rem minmax(0,1fr) 2rem 3.1rem
    }
  }
`;
