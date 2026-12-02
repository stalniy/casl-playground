import abilities from '../auth/abilities.ts?raw';
import ui from '../auth/enforcement.ts?raw';
import type { ScenarioId } from '../app/domain';

export const uiSource = ui;

export function abilitySource(id: ScenarioId) {
  const lines = abilities.split('\n');
  const scenarioDeclaration = `  ${id}(`;
  const start = lines.findIndex(line => line.startsWith(scenarioDeclaration));
  const end = lines.findIndex((line, index) => index > start && line === '  },');
  const method = lines
    .slice(start, end + 1)
    .map(line => {
      const startIndex = line.startsWith(scenarioDeclaration)
        ? scenarioDeclaration.length
        : 2;
      return line.slice(startIndex);
    })
    .join('\n');
  return `export function rulesFor(${method.slice(0, -1)}`;
}
