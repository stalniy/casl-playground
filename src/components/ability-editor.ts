import type { editor as MonacoEditor, IDisposable } from 'monaco-editor/editor';
import { LitElement, html, css, type PropertyValues } from 'lit';
import type { Model, Orm } from '../app/use-case/types';
import { editorBindings, loadEditorTypes, policyDeclarations } from './editor-language';

const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);
export const completionShortcutLabel = isMac ? 'Option+Esc' : 'Ctrl+Space';
let nextModel = 0;

export class AbilityEditor extends LitElement {
  static properties = {
    value: { type: String },
    editorLabel: { attribute: false },
    orm: { attribute: false },
    models: { attribute: false },
  };
  static styles = css`
    :host { display: block; min-width: 0 }
    .mount {
      height: clamp(var(--code-editor-min-height, 12rem), var(--editor-content-height, 12rem), var(--code-editor-max-height, 22rem));
      border: 1px solid var(--border);
      border-radius: 6px;
      background: var(--inset);
    }
    .mount:focus-within { outline: 2px solid var(--casl-focus, var(--p-focus)); outline-offset: -2px }
    .mount .monaco-editor {
      --vscode-editor-background: var(--inset);
      --vscode-editor-foreground: var(--text);
      --vscode-editorGutter-background: var(--inset);
      --vscode-editorLineNumber-foreground: var(--muted);
      --vscode-editorLineNumber-activeForeground: var(--text);
      --vscode-editorWidget-background: var(--surface);
      --vscode-editorWidget-foreground: var(--text);
      --vscode-editorWidget-border: var(--border);
      --vscode-editorHoverWidget-background: var(--surface);
      --vscode-editorHoverWidget-foreground: var(--text);
      --vscode-editorHoverWidget-border: var(--border);
      --vscode-editorHoverWidget-statusBarBackground: var(--raised);
      --vscode-editorHoverWidget-highlightForeground: var(--accent);
      --vscode-editorSuggestWidget-background: var(--surface);
      --vscode-editorSuggestWidget-foreground: var(--text);
      --vscode-editorSuggestWidget-border: var(--border);
      --vscode-editorSuggestWidget-selectedBackground: var(--accent-bg);
      --vscode-editorSuggestWidget-selectedForeground: var(--text);
      --vscode-editorSuggestWidget-highlightForeground: var(--accent);
      --vscode-editorSuggestWidget-focusHighlightForeground: var(--accent);
      --vscode-textCodeBlock-background: var(--inset);
      --vscode-textLink-foreground: var(--accent);
      --vscode-textLink-activeForeground: var(--accent);
    }
    .mount .monaco-editor .cursors-layer > .cursor {
      background-color: var(--code-cursor, var(--text));
      border-color: var(--code-cursor, var(--text));
    }
    .mount .monaco-editor .mtk1 { color: var(--text) }
    .mount .monaco-editor .mtk3 { color: var(--muted) }
    .mount .monaco-editor .mtk4 { color: var(--code-literal) }
    .mount .monaco-editor .mtk5 { color: var(--code-string) }
    .mount .monaco-editor .mtk6 { color: var(--code-keyword) }
    .mount .monaco-editor .mtk7 { color: var(--code-type) }
  `;

  value = '';
  editorLabel = 'Ability definition';
  orm?: Orm;
  models: readonly Model[] = [];
  #editor?: MonacoEditor.IStandaloneCodeEditor;
  #context?: IDisposable;
  #completions?: IDisposable;
  #contextSource = '';
  #bindings?: Awaited<ReturnType<typeof loadEditorTypes>>;
  #mountVersion = 0;
  #loadError = '';

  connectedCallback() {
    super.connectedCallback();
    if (this.hasUpdated) void this.#mount();
  }

  disconnectedCallback() {
    this.#unmount();
    super.disconnectedCallback();
  }

  protected updated(changed: PropertyValues<this>) {
    if (!this.#editor || changed.has('orm')) {
      if (this.isConnected && (changed.has('orm') || !this.#mountVersion)) void this.#mount();
      return;
    }
    if (changed.has('models')) void this.#setContext();
    if (changed.has('editorLabel')) this.#editor.updateOptions({ ariaLabel: this.editorLabel });
    if (changed.has('value') && this.#editor.getValue() !== this.value) this.#editor.setValue(this.value);
  }

  #unmount() {
    this.#mountVersion++;
    const model = this.#editor?.getModel();
    this.#editor?.dispose();
    model?.dispose();
    this.#context?.dispose();
    this.#completions?.dispose();
    this.#completions = undefined;
    this.#editor = undefined;
    this.#context = undefined;
    this.#contextSource = '';
    this.#bindings = undefined;
  }

  async #mount() {
    this.#unmount();
    const version = this.#mountVersion;
    const orm = this.orm;
    const bindingsPromise = loadEditorTypes(orm ?? 'policy').then(
      bindings => ({ bindings }),
      error => ({ error }),
    );
    try {
      const monaco = await import('./monaco');
      if (!this.isConnected || version !== this.#mountVersion) return;
      const { editor, sheet, javascriptDefaults, typescriptDefaults, Uri, KeyCode, KeyMod } = monaco;
      const root = this.shadowRoot!;
      if (!root.adoptedStyleSheets.includes(sheet)) root.adoptedStyleSheets = [sheet, ...root.adoptedStyleSheets];
      const defaults = orm ? javascriptDefaults : typescriptDefaults;
      const mount = this.renderRoot.querySelector<HTMLElement>('.mount')!;
      const uri = Uri.parse(`file:///casl-editor/${++nextModel}/source.${orm ? 'js' : 'ts'}`);
      if (!orm) this.#completions = monaco.playgroundCompletions(uri);
      const model = editor.createModel(this.value, orm ? 'javascript' : 'typescript', uri);
      this.#editor = editor.create(mount, {
        model,
        ariaLabel: this.editorLabel,
        theme: monaco.themeName,
        automaticLayout: true,
        tabFocusMode: true,
        editContext: false,
        minimap: { enabled: false },
        renderLineHighlight: 'none',
        wordBasedSuggestions: 'off',
        wordWrap: 'on',
        scrollBeyondLastLine: false,
        padding: { top: 8, bottom: 8 },
        fontFamily: getComputedStyle(mount).getPropertyValue('--casl-mono').trim() ||
          getComputedStyle(mount).getPropertyValue('--p-mono').trim(),
        fontSize: 13,
        lineHeight: 21,
        tabSize: 2,
        quickSuggestions: { other: 'on', strings: 'on', comments: 'off' },
      });
      mount.style.setProperty('--editor-content-height', `${this.#editor.getContentHeight()}px`);
      this.#editor.onDidContentSizeChange(({ contentHeight }) =>
        mount.style.setProperty('--editor-content-height', `${contentHeight}px`));
      if (isMac) {
        this.#editor.addCommand(KeyMod.Alt | KeyCode.Escape, () =>
          this.#editor?.trigger('keyboard', 'editor.action.triggerSuggest', undefined));
      }
      this.#editor.onDidChangeModelContent(() => {
        const value = model.getValue();
        if (value === this.value) return;
        this.value = value;
        this.dispatchEvent(new CustomEvent('ability-input', { detail: value, bubbles: true }));
      });

      this.#loadError = '';
      this.requestUpdate();
      const result = await bindingsPromise;
      if (!this.isConnected || version !== this.#mountVersion) return;
      if ('error' in result) throw result.error;
      this.#bindings = result.bindings;
      monaco.addEditorLibraries(defaults, result.bindings.files);
      this.#registerContext(defaults, uri.toString());
    } catch (error) {
      if (this.isConnected && version === this.#mountVersion) {
        if (!this.#editor) {
          this.#unmount();
          this.#loadError = 'The code editor could not load.';
        } else {
          this.#loadError = 'Editor language support could not load.';
        }
        this.requestUpdate();
        console.error(error);
      }
    }
  }

  async #setContext() {
    const { javascriptDefaults, typescriptDefaults } = await import('./monaco');
    const model = this.#editor?.getModel();
    if (model && this.#bindings) {
      this.#registerContext(this.orm ? javascriptDefaults : typescriptDefaults, model.uri.toString());
    }
  }

  #registerContext(defaults: typeof import('./monaco').typescriptDefaults, uri: string) {
    const { bindings, declarations } = this.#bindings!;
    const exports = editorBindings(this.orm, bindings).join(', ');
    const policy = this.orm ? '' : policyDeclarations(this.models);
    const source = `// ${exports}\n${declarations}\n${policy}`;
    if (source === this.#contextSource) return;
    this.#context?.dispose();
    this.#contextSource = source;
    this.#context = defaults.addExtraLib(source, uri.replace(/source\.[jt]s$/, 'context.d.ts'));
  }

  focus() { this.#editor?.focus(); }

  render() {
    return html`<div class="mount"></div>${this.#loadError ? html`<p role="alert">${this.#loadError}</p>` : ''}`;
  }
}

if (!customElements.get('casl-ability-editor')) customElements.define('casl-ability-editor', AbilityEditor);
