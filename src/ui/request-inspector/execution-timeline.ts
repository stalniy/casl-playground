import { html, nothing } from "lit";
import { map } from "lit/directives/map.js";
import type { ExecutionStep } from "../../api";
import type { HttpTrace } from "../../app/protocol";
import { highlighted } from "../shared/code";
import { docsLink } from "../shared/docs-link";
import { json } from "../shared/json";
import { formatInspectorSql } from "./format-sql";
import { payload } from "./payload";

function bindings(params: unknown[]) {
  return params.length
    ? html`
      <p class="trace-bindings"><strong>Bindings</strong>
        <code>${highlighted(JSON.stringify(params), "json")}</code></p>`
    : nothing;
}

export function statusPill(status: number) {
  return html`<span class="pill ${status < 400 ? "good" : "bad"}">HTTP ${status}</span>`;
}

function traceStep(step: ExecutionStep, trace: HttpTrace) {
  switch (step.kind) {
    case "sql": {
      const statement = step.statement;
      const title = statement.sql.match(/^\s*([A-Z]+)/i)?.[1]?.toUpperCase() ?? "SQL";
      const count = statement.rows ?? statement.affected;
      const result = statement.rows !== undefined ? "returned" : "affected";
      return html`
        <div class="trace-step-head"><h3>PostgreSQL · ${title}</h3>
          ${count === undefined ? nothing : html`<span class="pill">${count} ${result}</span>`}
        </div>
        <pre><code>${highlighted(formatInspectorSql(statement.sql), "sql")}</code></pre>
        ${bindings(statement.params)}
        ${statement.error ? html`<p class="error trace-note">${statement.error}</p>` : nothing}
        ${statement.sample?.length
          ? html`
            <details class="trace-details">
              <summary>${statement.rows === statement.sample.length ? "Returned rows" : `First ${statement.sample.length} returned rows`}</summary>
          <pre>${highlighted(json(statement.sample), "json")}</pre>
            </details>`
          : nothing}`;
    }
    case "identity":
      return html`
        <div class="trace-step-head"><h3>User identity</h3>
          <span class="pill ${step.user ? "good" : "bad"}">${step.user?.id ?? step.requested}</span>
        </div>
        <p class="trace-note meta">${step.user ? `${step.user.name} · ${step.user.role} · ${step.user.tenantId}` : "No user matched the supplied identity."}</p>`;
    case "check": {
      const { decision } = step;
      const { call } = decision;
      const subject = call.attributes ? `subject(${JSON.stringify(call.type)}, resource)` : JSON.stringify(call.type);
      const source = `ability.can(${JSON.stringify(call.action)}, ${subject}) // ${decision.allowed}`;
      const uiPermission = decision.purpose === "ui-permission";
      const title = uiPermission ? "CASL · UI permission" : decision.stage === "type" ? "CASL · Type check" : "CASL · Record check";
      return html`
        <div class="trace-step-head"><h3>${title}</h3>
          <span class=${uiPermission ? "pill" : `pill ${decision.allowed ? "good" : "bad"}`}>${uiPermission ? (decision.allowed ? "Enabled" : "Disabled") : (decision.allowed ? "Allowed" : "Denied")}</span>
        </div>
        ${uiPermission
          ? html`<p class="trace-note meta">Sets $permissions.${call.action} in the response so the UI can enable or disable this action.</p>`
          : nothing}
        <pre><code>${highlighted(source, "typescript")}</code></pre>
        ${decision.stage === "type" && decision.allowed
          ? html`<p class="trace-note meta">CASL found a possible grant. The SQL predicate applies the record conditions.</p>`
          : nothing}
        ${call.attributes
          ? html`
            <details class="trace-details">
              <summary>Resource passed to CASL · ${decision.resourceId}</summary>
          <pre>${highlighted(json(call.attributes), "json")}</pre>
            </details>`
          : nothing}
        ${decision.relevantRules.length
          ? html`
            <details class="trace-details">
              <summary>${decision.matchingRule && decision.stage === "object" ? "Matching rule and rule order" : "Relevant rules"}</summary>
          <pre>${highlighted(json({ [decision.stage === "object" ? "matchingRule" : "ruleForTypeCheck"]: decision.matchingRule, rulesInPriorityOrder: decision.relevantRules }), "json")}</pre>
            </details>`
          : nothing}`;
    }
    case "predicate": {
      const { filter } = step;
      return html`
        <div class="trace-step-head"><h3>Authorization predicate</h3><span class="pill">UCAST</span>
          ${docsLink("advanced/ability-to-database-query/", "Filter records with CASL")}
        </div>
        <pre><code>${highlighted(`accessibleBy(ability, '${filter.action}').ofType('${filter.subject}')`, "typescript")}</code></pre>
        <pre><code>${highlighted(formatInspectorSql(filter.predicate), "sql")}</code></pre>
        ${bindings(filter.params)}`;
    }
    case "response":
      return html`
        <div class="trace-step-head"><h3>Response</h3>${statusPill(step.status)}</div>
        ${trace.response.body
          ? html`
            <details class="trace-details" ?open=${step.status >= 400}>
              <summary>Response body</summary><pre>${payload(trace.response.body)}</pre>
            </details>`
          : nothing}`;
  }
}

export function executionTimeline(trace: HttpTrace) {
  const groups: ExecutionStep[][] = [];
  for (const step of trace.steps) {
    const previous = groups.at(-1);
    const uiPermission = step.kind === "check" && step.decision.purpose === "ui-permission";
    const previousIsUi = previous?.[0]?.kind === "check" && previous[0].decision.purpose === "ui-permission";
    if (previousIsUi && (uiPermission || step.kind === "sql")) previous.push(step);
    else groups.push([step]);
  }
  return html`
    <ol class="execution-trace" aria-label="Request execution trace">
      ${map(groups, (steps) => {
        const step = steps[0];
        const uiPermission = step.kind === "check" && step.decision.purpose === "ui-permission";
        return html`
          <li
            data-step=${step.kind}
            data-purpose=${uiPermission ? "ui-permission" : nothing}
          >${uiPermission
            ? html`
              <details class="ui-permissions">
                <summary>UI permissions · ${steps.filter(item => item.kind === "check").length} checks</summary>
                ${map(steps, item => html`<div class="ui-permission-step">${traceStep(item, trace)}</div>`)}
              </details>`
            : traceStep(step, trace)}
          </li>
        `;
      })}
    </ol>
  `;
}
