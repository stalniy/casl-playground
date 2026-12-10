import { tsPlugin } from '@sveltejs/acorn-typescript';
import { Parser } from 'acorn';
import abilities from '../../auth/abilities.ts?raw';
import ui from '../../auth/enforcement.ts?raw';
import type { ScenarioId } from '../../app/domain';

export const uiSource = ui;
const parser = Parser.extend(tsPlugin());
const caslImport = "import { Ability, AbilityBuilder, createMongoAbility } from '@casl/ability';\n\n";

export function abilitySource(id: ScenarioId, savedSource?: string) {
  let source = savedSource;
  if (source === undefined) {
    const lines = abilities.split('\n');
    const start = lines.findIndex(line => line.startsWith(`  ${id}(`));
    const end = lines.findIndex((line, index) => index > start && line === '  },');
    const method = lines.slice(start, end + 1).map(line => line.slice(2)).join('\n');
    source = `function ${method.slice(0, -1)}`;
  }

  try {
    const program = parser.parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
    const statement = program.body.find(node => node.type !== 'ImportDeclaration');
    const exported = statement?.type === 'ExportNamedDeclaration';
    const declaration = exported ? statement.declaration : statement;
    if (!statement || program.body.filter(node => node.type !== 'ImportDeclaration').length !== 1 || declaration?.type !== 'FunctionDeclaration' ||
        (declaration.id?.name !== id && declaration.id?.name !== 'rulesFor')) return source;
    const user = declaration.params[0];
    if (user?.type !== 'Identifier' || user.name !== 'user') return source;
    const typed = source.slice(user.start, user.end) === 'user'
      ? source.slice(0, user.end) + ': User' + source.slice(user.end)
      : source;
    const normalized = typed.slice(0, statement.start) + (exported ? '' : 'export ') +
      typed.slice(statement.start, declaration.id.start) + 'rulesFor' + typed.slice(declaration.id.end);
    return program.body.some(node => node.type === 'ImportDeclaration') ? normalized : caslImport + normalized;
  } catch {
    return source;
  }
}
