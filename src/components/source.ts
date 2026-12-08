import { parser } from '@lezer/javascript';
import abilities from '../auth/abilities.ts?raw';
import ui from '../auth/enforcement.ts?raw';
import type { ScenarioId } from '../app/domain';

export const uiSource = ui;
const typescript = parser.configure({ dialect: 'ts' });

export function abilitySource(id: ScenarioId, savedSource?: string) {
  let source = savedSource;
  if (source === undefined) {
    const lines = abilities.split('\n');
    const start = lines.findIndex(line => line.startsWith(`  ${id}(`));
    const end = lines.findIndex((line, index) => index > start && line === '  },');
    const method = lines.slice(start, end + 1).map(line => line.slice(2)).join('\n');
    source = `function ${method.slice(0, -1)}`;
  }

  const script = typescript.parse(source).topNode;
  const exported = script.getChild('ExportDeclaration');
  const declaration = (exported ?? script).getChild('FunctionDeclaration');
  const name = declaration?.getChild('VariableDefinition');
  if (!declaration || !name || source.slice(name.from, name.to) !== id) return source;

  const prefix = exported ? '' : 'export ';
  return source.slice(0, declaration.from) + prefix + source.slice(declaration.from, name.from) +
    'rulesFor' + source.slice(name.to);
}
