import abilities from '../auth/abilities.ts?raw';
import ui from '../auth/enforcement.ts?raw';
import type { ScenarioId } from '../app/domain';

export const uiSource = ui;

export function abilitySource(id: ScenarioId) {
  const lines = abilities.split('\n');
  const start = lines.findIndex(line => line.startsWith(`  ${id}(`));
  const end = lines.findIndex((line, index) => index > start && line === '  },');
  const method = lines.slice(start, end + 1).map(line => line.slice(2)).join('\n');
  return `function ${method.slice(0, -1)}`;
}
