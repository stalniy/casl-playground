import { html } from 'lit';
import { confirmation, dialogActions, type DialogActions, type DialogContent } from './dialog';
import './ability-editor';

interface AbilityDialogView extends DialogActions {
  draft: string;
  source: string;
  updateDraft: (draft: string) => void;
  save: (restore?: boolean) => void;
}

export function abilityDialog(kind: 'ability' | 'restore-ability', view: AbilityDialogView): DialogContent {
  if (kind === 'restore-ability') {
    return {
      title: 'Restore default ability?',
      confirm: true,
      body: confirmation(view, 'Replace the saved policy with the default ability. Your project data will be kept.',
        'Restore default', () => view.save(true)),
    };
  }
  return {
    title: 'Edit ability',
    wide: true,
    body: html`<form @submit=${(event: SubmitEvent) => { event.preventDefault(); view.save(); }}>
        <casl-ability-editor .value=${view.draft}
          @ability-input=${(event: CustomEvent<string>) => view.updateDraft(event.detail)}></casl-ability-editor>
        <p class="policy-feedback meta">Use can, cannot, and conditions on the playground’s resource fields.</p>
        ${dialogActions(view, 'Save & apply', false, view.draft === view.source)}
      </form>`,
  };
}
