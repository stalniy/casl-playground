import { html } from "lit";
import type { HttpTrace } from "../../app/protocol.ts";
import { highlighted } from "../shared/code.ts";
import { json } from "../shared/json.ts";

export function payload(value: string | null) {
  if (value === null || value === "") return "—";
  try {
    return highlighted(json(JSON.parse(value)), "json");
  }
  catch {
    return value;
  }
}

export function headersAndBody(trace: HttpTrace) {
  return html`
    <div class="detail-part">
      <h3>Request</h3>
      <pre>${highlighted(json(trace.request.headers), "json")}</pre>
      <pre>${payload(trace.request.body)}</pre>
    </div>
    <div class="detail-part">
      <h3>Response</h3>
      <pre>${highlighted(json(trace.response.headers), "json")}</pre>
      <pre>${payload(trace.response.body)}</pre>
    </div>`;
}
