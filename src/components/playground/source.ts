import abilities from "../../auth/abilities.ts?raw";
import type { ScenarioId } from "../../app/domain";

export function abilitySource(id: ScenarioId) {
  const lines = abilities.split("\n");
  const start = lines.findIndex(line => line.startsWith(`  ${id}(`));
  const end = lines.findIndex((line, index) => index > start && line === "  },");
  const method = lines.slice(start, end + 1).map(line => line.slice(2)).join("\n");
  return "import { Ability, AbilityBuilder, createMongoAbility } from \"@casl/ability\";\n"
    + "import type { AppAbility, User } from \"./schema.ts\";\n\n"
    + `export function ${method.slice(0, -1)
      .replace(`${id}(user)`, "rulesFor(user: User): AppAbility")
      .replace("AbilityBuilder<Ability<string>>", "AbilityBuilder<AppAbility>")
      .replace("AbilityBuilder(createMongoAbility)", "AbilityBuilder<AppAbility>(createMongoAbility)")}`;
}
