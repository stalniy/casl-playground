import { LitElement, html, css } from "lit";
import { highlighted } from "../shared/code.ts";
import { docsLink, docsLinkStyles } from "../shared/docs-link.ts";
import { json } from "../shared/json.ts";
import { sharedStyles } from "../shared/styles.ts";

export class ResolvedRules extends LitElement {
  static properties = { rules: { attribute: false }, inspect: { attribute: false } };
  static styles = [sharedStyles, docsLinkStyles, css`
    :host {
      display: block;
      margin-top: .65rem
    }
    summary {
      cursor: pointer;
      font-size: .88rem;
      font-weight: 600
    }
  `];

  rules: unknown = [];
  inspect?: () => void;

  #toggle(event: Event) {
    if ((event.currentTarget as HTMLDetailsElement).open) this.inspect?.();
  }

  render() {
    return html`
      <details class="code-details" @toggle=${this.#toggle}>
        <summary>
          <span>Resolved CASL rules</span>
          <span style="float: right">
            ${docsLink("guide/define-rules/#ability-builder-class", "Define ability rules")}
          </span>
        </summary>
      <pre>${highlighted(json(this.rules), "json")}</pre>
      </details>`;
  }
}

customElements.define("casl-resolved-rules", ResolvedRules);
