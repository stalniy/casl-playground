import { tsPlugin } from '@sveltejs/acorn-typescript';
import { Parser } from 'acorn';
import abilities from '../../auth/abilities.ts?raw';
import ui from '../../auth/enforcement.ts?raw';
import type { ScenarioId } from '../../app/domain';

export const uiSource = ui;
const parser = Parser.extend(tsPlugin());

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
    const statement = program.body[0];
    const exported = statement?.type === 'ExportNamedDeclaration';
    const declaration = exported ? statement.declaration : statement;
    if (program.body.length !== 1 || declaration?.type !== 'FunctionDeclaration' || declaration.id?.name !== id) return source;
    return source.slice(0, statement.start) + (exported ? '' : 'export ') +
      source.slice(statement.start, declaration.id.start) + 'rulesFor' + source.slice(declaration.id.end);
  } catch {
    return source;
  }
}
