import { html, nothing } from "lit";
import { map } from "lit/directives/map.js";
import type { ExecutionStep } from "../../api/index.ts";
import type { HttpTrace } from "../../app/protocol.ts";
import { highlighted } from "../shared/code.ts";
import { docsLink } from "../shared/docs-link.ts";
import { json } from "../shared/json.ts";
import { formatInspectorSql } from "./format-sql.ts";
import { payload } from "./payload.ts";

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
      const { use, fields, defaultFieldOnly } = filter;
      const fieldLevel = Boolean(fields || defaultFieldOnly);
      const scope = fields?.join(", ") ?? (defaultFieldOnly ? "fields without an override" : "");
      const title = fieldLevel
        ? "Field predicate"
        : use?.clause === "SELECT" ? "Action permission predicate" : "Record predicate";
      const options = fields
        ? `, { fields: ${JSON.stringify(fields)} }`
        : defaultFieldOnly ? ", { nonRestrictedFields: true }" : "";
      const source = `accessibleBy(ability, ${JSON.stringify(filter.action)}).ofType(${JSON.stringify(filter.subject)}${options})`;
      let purpose: typeof nothing | ReturnType<typeof html> | string = nothing;
      if (use?.clause === "SELECT") {
        const path = `$permissions.${filter.action}`;
        const permission = use.permission === "action" ? path : `${path}.${use.permission}`;
        purpose = html`Sets ${use.permission === "allowed-and-default"
          ? html`<code>${path}.allowed</code> and <code>${path}.defaultFieldAllowed</code>`
          : html`<code>${permission}</code>`}${scope ? html` for ${scope}` : nothing}.`;
      }
      else if (use?.clause === "WHERE") {
        const row = use.row ? ` on the ${use.row} row` : "";
        purpose = fieldLevel
          ? `Requires permission for ${scope}${row}.`
          : use.row ? `Checks record permission${row}.` : "Filters records for this action.";
      }
      return html`
        <div class="trace-step-head">
          <h3>${title} · ${filter.action} ${filter.subject}</h3>
          ${use ? html`<span class="pill">${use.clause}</span>` : nothing}
          ${docsLink("advanced/ability-to-database-query/", "CASL to SQL")}
        </div>
        ${purpose === nothing ? nothing : html`<p class="trace-note meta">${purpose}</p>`}
        <pre><code>${highlighted(source, "typescript")}</code></pre>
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

function permissionGroup(step: ExecutionStep) {
  if (step.kind === "check" && step.decision.purpose === "ui-permission") return "ui-permission";
  if (step.kind === "predicate" && step.filter.use?.clause === "SELECT") {
    return "response-permissions";
  }
}

export function executionTimeline(trace: HttpTrace) {
  const groups: ExecutionStep[][] = [];
  for (const step of trace.steps) {
    const previous = groups.at(-1);
    const purpose = permissionGroup(step);
    const previousPurpose = previous && permissionGroup(previous[0]);
    if (previous && previousPurpose
      && (purpose === previousPurpose || (previousPurpose === "ui-permission" && step.kind === "sql"))) {
      previous.push(step);
    }
    else groups.push([step]);
  }
  return html`
    <ol class="execution-trace" aria-label="Request execution trace">
      ${map(groups, (steps) => {
        const step = steps[0];
        const purpose = permissionGroup(step);
        const summary = purpose === "response-permissions"
          ? `Response permissions · ${steps.length} SQL predicate${steps.length === 1 ? "" : "s"}`
          : `UI permissions · ${steps.filter(item => item.kind === "check").length} checks`;
        return html`
          <li
            data-step=${step.kind}
            data-purpose=${purpose ?? nothing}
          >${purpose
            ? html`
              <details class="ui-permissions">
                <summary>${summary}</summary>
                ${purpose === "response-permissions"
                  ? html`<p class="trace-note meta">These predicates compute <code>$permissions</code> for the UI. They do not filter rows.</p>`
                  : nothing}
                ${map(steps, item => html`<div class="ui-permission-step">${traceStep(item, trace)}</div>`)}
              </details>`
            : traceStep(step, trace)}
          </li>
        `;
      })}
    </ol>
  `;
}
