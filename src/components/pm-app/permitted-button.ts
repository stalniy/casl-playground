import { html, nothing } from 'lit';
import { ifDefined } from 'lit/directives/if-defined.js';
import type { inspectAbility } from '../../auth/enforcement';
import { icon, type IconName } from '../shared/icon';

function permittedButton(label: string, decision: ReturnType<typeof inspectAbility>, run: () => void,
  options: { icon: IconName; className?: string; iconOnly?: boolean; unavailable?: string }, disabled: boolean) {
  const note = decision.allowed ? options.unavailable : decision.matchingRule?.inverted
    ? 'A matching cannot rule denies this action.'
    : decision.action === 'create'
      ? `No matching rule grants ${decision.action}`
      : `No matching rule grants ${decision.action} on this ${decision.subject.toLowerCase()}.`;
  const description = note ? `${label}. ${note}` : label;
  return html`
    <span class="button-tip" data-tooltip=${ifDefined(note)}
      role=${ifDefined(note ? 'group' : undefined)} aria-label=${ifDefined(note ? description : undefined)}
      title=${ifDefined(!note && options.iconOnly ? label : undefined)} tabindex=${ifDefined(note ? '0' : undefined)}>
      <button
        class="app-action ${options.className ?? ''} ${options.iconOnly ? 'icon-action' : ''}"
        aria-haspopup="dialog"
        aria-label=${description}
        ?disabled=${!!note || disabled}
        @click=${run}
      >
        ${icon(options.icon)}${options.iconOnly ? nothing : label}
      </button>
    </span>`;
}

export function actionButton(disabled: boolean) {
  return (...args: [label: string, decision: Parameters<typeof permittedButton>[1], run: () => void,
    options: Parameters<typeof permittedButton>[3]]) => permittedButton(...args, disabled);
}
