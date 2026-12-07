import { EditorState } from '@codemirror/state';
import { EditorView, keymap, lineNumbers } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { javascript } from '@codemirror/lang-javascript';
import { syntaxHighlighting } from '@codemirror/language';
import { LitElement, html, css, type PropertyValues } from 'lit';
import { codeHighlight } from '../shared/code';

export class AbilityEditor extends LitElement {
  static properties = { value: { type: String } };
  static styles = css`
    :host { display: block; min-width: 0 }
    .mount { border: 1px solid var(--border); border-radius: 6px; background: var(--inset); overflow: hidden }
  `;
  value = '';
  #editor?: EditorView;

  connectedCallback() {
    super.connectedCallback();
    if (this.hasUpdated) this.#mount();
  }

  disconnectedCallback() {
    this.#editor?.destroy();
    this.#editor = undefined;
    super.disconnectedCallback();
  }

  protected firstUpdated() { this.#mount(); }

  protected updated(changed: PropertyValues<this>) {
    if (!changed.has('value') || !this.#editor) return;
    const doc = this.#editor.state.doc;
    if (doc.toString() !== this.value) {
      this.#editor.dispatch({ changes: { from: 0, to: doc.length, insert: this.value } });
    }
  }

  #mount() {
    this.#editor = new EditorView({
      root: this.shadowRoot!,
      parent: this.renderRoot.querySelector('.mount')!,
      state: EditorState.create({
        doc: this.value,
        extensions: [
          javascript({ typescript: true }),
          lineNumbers(),
          history(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          syntaxHighlighting(codeHighlight),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ 'aria-label': 'Ability definition', 'spellcheck': 'false' }),
          EditorView.theme({
            '&': { color: 'var(--text)', minHeight: '12rem', maxHeight: '22rem', fontSize: '.8125rem' },
            '.cm-scroller': { overflow: 'auto', fontFamily: 'var(--casl-mono, var(--p-mono))', lineHeight: '1.6' },
            '.cm-content': { caretColor: 'var(--text)', padding: '.45rem 0' },
            '.cm-gutters': { color: 'var(--muted)', backgroundColor: 'var(--raised)', borderColor: 'var(--border)' },
            '.cm-activeLine': { backgroundColor: 'var(--raised)' },
            '&.cm-focused': { outline: '2px solid var(--casl-focus, var(--p-focus))', outlineOffset: '-2px' },
            '.token-keyword': { color: 'var(--code-keyword)' },
            '.token-string': { color: 'var(--code-string)' },
            '.token-literal': { color: 'var(--code-literal)' },
            '.token-comment': { color: 'var(--muted)', fontStyle: 'italic' },
            '.token-type': { color: 'var(--code-type)' },
            '.token-property': { color: 'var(--code-property)' },
            '.token-punctuation': { color: 'var(--muted)' },
          }),
          EditorView.updateListener.of(update => {
            if (!update.docChanged) return;
            const value = update.state.doc.toString();
            if (value === this.value) return;
            this.value = value;
            this.dispatchEvent(new CustomEvent('ability-input', { detail: value, bubbles: true }));
          }),
        ],
      }),
    });
  }

  focus() { this.#editor?.focus(); }

  render() { return html`<div class="mount"></div>`; }
}

if (!customElements.get('casl-ability-editor')) customElements.define('casl-ability-editor', AbilityEditor);
