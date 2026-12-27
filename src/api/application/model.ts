import { createPostgresDb } from "../infrastructure/db/postgres-schema";
import { findEntitySchema } from "../infrastructure/repositories/entity-schema-repository";
import { generateSeeds } from "../infrastructure/seeds/generate-seeds";

export async function generateModelSeeds(sql: string) {
  const candidate = await createPostgresDb(sql, {});
  if (!candidate.ok) return candidate;
  try {
    const schema = await findEntitySchema(candidate.value);
    if (!schema.ok) return schema;
    return await generateSeeds(schema.value);
  }
  finally {
    await candidate.value.close();
  }
}
