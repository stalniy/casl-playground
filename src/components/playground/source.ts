import abilities from "../../auth/abilities.ts?raw";
import type { ScenarioId } from "../../app/domain";

const caslImport = "import { Ability, AbilityBuilder, createMongoAbility } from '@casl/ability';\n\n";

export function abilitySource(id: ScenarioId, savedSource?: string) {
  if (savedSource !== undefined) return savedSource;

  const lines = abilities.split("\n");
  const start = lines.findIndex(line => line.startsWith(`  ${id}(`));
  const end = lines.findIndex((line, index) => index > start && line === "  },");
  const method = lines.slice(start, end + 1).map(line => line.slice(2)).join("\n");
  return caslImport + "export function rulesFor(user: User)" + method.slice(`${id}(user)`.length, -1);
}
