import type { AnyAbility } from "@casl/ability";
import { failure, success } from "../../domain/result";
import type { Action, EntityTypeMetadata, Identity, SaveEntityInstruction, Row, ScenarioId } from "../../../app/domain";
import { ruleTarget } from "../../../app/inspectAbility";
import { EntityRepository } from "../../infra/repositories/EntityRepository";
import { traceAuthorization } from "../traceAuthorization";
import type { ExecutionTrace } from "../trace";
import type { DbAdapter } from "../../infra/db/createDbAdapter";
import type { EntitySchemaService } from "./EntitySchemaService";

import { hasRecordKey, type EntityType } from "../../domain/EntitySchema";
import { DATABASE_INPUT_ERRORS, invalidDatabaseInput } from "../../infra/db/invalidDatabaseInput";
import { collectSaveEntityInstructionPaths } from "../../domain/collectSaveEntityInstructionPaths";

export interface EntityActor {
  identity: Identity;
  scenarioId: ScenarioId;
  ability: AnyAbility;
}

type EntityAuthorization = ReturnType<typeof traceAuthorization>
  & Pick<EntityActor, "scenarioId" | "ability">;

export class EntityService {
  readonly #entityRepository: EntityRepository;
  readonly #entitySchemaService: EntitySchemaService;
  readonly #trace: ExecutionTrace;

  constructor(db: DbAdapter, entitySchemaService: EntitySchemaService, trace: ExecutionTrace) {
    this.#entityRepository = new EntityRepository(db);
    this.#entitySchemaService = entitySchemaService;
    this.#trace = trace;
  }

  #hasRelationalConditions(auth: EntityAuthorization, action: Action, entity: EntityTypeMetadata) {
    const { scenarioId, ability } = auth;
    const target = ruleTarget(scenarioId, action, entity.name);
    return ability.rulesFor(target.action, target.type).some(rule =>
      JSON.stringify(rule.conditions)?.includes("\"$elemMatch\":"));
  }

  #fieldPermissions(
    auth: EntityAuthorization,
    action: Action,
    entity: EntityTypeMetadata,
    paths: string[],
  ) {
    const { scenarioId, ability } = auth;
    const predicate = auth.accessibleBy(action);
    const allowed = predicate.ofType(entity.name);
    const target = ruleTarget(scenarioId, action, entity.name);
    const fieldRules = scenarioId === "claims"
      ? []
      : ability.possibleRulesFor(target.action, target.type).filter(rule => rule.fields);
    const affectedPaths = paths.filter(field =>
      fieldRules.some(rule => rule.matchesField(field)));
    const groups = new Map<string, string[]>();
    for (const field of affectedPaths) {
      const key = ability.rulesFor(target.action, target.type, field)
        .map(rule => rule.priority).join(",");
      const group = groups.get(key);
      if (group) group.push(field);
      else groups.set(key, [field]);
    }
    return {
      allowed,
      defaultFieldAllowed: fieldRules.some(rule => !rule.inverted)
        ? predicate.ofType(entity.name, { defaultFieldOnly: true })
        : allowed,
      fieldGroups: [...groups.values()].map(fields => ({
        fields,
        predicate: predicate.ofType(entity.name, { field: fields[0] }),
      })),
    };
  }

  #savePermissions(
    auth: EntityAuthorization,
    entity: EntityTypeMetadata,
    draft: SaveEntityInstruction,
  ) {
    const { scenarioId, ability } = auth;
    const action = draft.action;
    const target = ruleTarget(scenarioId, action, entity.name);
    const hasFieldRestrictions = scenarioId !== "claims"
      && ability.possibleRulesFor(target.action, target.type).some(rule => rule.fields);
    if (!hasFieldRestrictions) {
      return { where: auth.accessibleBy(action).ofType(entity.name), fieldPredicates: [] };
    }
    const paths = collectSaveEntityInstructionPaths(draft);
    const { allowed, defaultFieldAllowed, fieldGroups }
      = this.#fieldPermissions(auth, action, entity, paths);
    const fieldPredicates = fieldGroups.map(group => group.predicate);
    const scopedPaths = new Set(fieldGroups.flatMap(group => group.fields));
    if (defaultFieldAllowed !== allowed
      && paths.some(path => !scopedPaths.has(path))) {
      fieldPredicates.push(defaultFieldAllowed);
    }
    return { where: allowed, fieldPredicates };
  }

  #permissions(
    auth: EntityAuthorization,
    entityType: EntityType,
  ) {
    const entity = entityType.metadata;
    return {
      read: this.#fieldPermissions(auth, "read", entity, entityType.fieldPaths()),
      update: this.#fieldPermissions(auth, "update", entity, entityType.fieldPaths(true)),
      delete: { allowed: auth.accessibleBy("delete").ofType(entity.name) },
    };
  }

  async #loadAggregateRoot(name: string, actor: EntityActor) {
    const entitySchema = await this.#entitySchemaService.load();
    const { scenarioId, ability } = actor;
    const entityType = entitySchema.getEntityType(name);
    if (!entityType) return failure("invalid", "Unknown entity.");

    if (entitySchema.isEmbeddedEntity(entityType.metadata.name)) {
      return failure("invalid", "Embedded records must be accessed through their aggregate root.");
    }
    return success({
      entityType,
      auth: {
        ...traceAuthorization(scenarioId, this.#trace, entitySchema, ability),
        scenarioId,
        ability,
      },
    });
  }

  async list(actor: EntityActor, name: string, filters: Record<string, string[]> = {}) {
    const entity = await this.#loadAggregateRoot(name, actor);
    if (!entity.ok) return entity;
    const { entityType, auth } = entity.value;
    const metadata = entityType.metadata;
    const columnFilters: [string, string[]][] = [];
    for (const [field, values] of Object.entries(filters)) {
      if (field === "key" && metadata.key.length !== 1) {
        return failure("invalid", "Filter composite keys by their individual columns.");
      }
      const column = field === "key" ? metadata.key[0] : field;
      if (!metadata.columns.some(item => item.name === column)) {
        return failure("invalid", `Unknown filter column: ${column}.`);
      }
      columnFilters.push([column, values]);
    }
    const rows = await this.#entityRepository.list(
      entityType,
      auth.accessibleBy("read").ofType(metadata.name),
      this.#permissions(auth, entityType),
      columnFilters,
    );
    return success({ rows, entityType });
  }

  async get(actor: EntityActor, name: string, key: Row) {
    const entity = await this.#loadAggregateRoot(name, actor);
    if (!entity.ok) return entity;
    const { entityType, auth } = entity.value;
    const metadata = entityType.metadata;
    if (!auth.check("read", metadata.name)) {
      return failure("denied", "Read denied.");
    }

    if (!hasRecordKey(metadata, key)) return failure("invalid", "Missing record key.");
    const row = await this.#entityRepository.find(
      entityType,
      key,
      auth.accessibleBy("read").ofType(metadata.name),
      this.#permissions(auth, entityType),
    );
    if (!row) return failure("denied", "Read denied.");
    return success({ row, entityType });
  }

  async delete(actor: EntityActor, name: string, key: Row) {
    const entity = await this.#loadAggregateRoot(name, actor);
    if (!entity.ok) return entity;
    const { entityType, auth } = entity.value;
    const metadata = entityType.metadata;
    if (metadata.table === "users" && key.id != null && String(key.id) === actor.identity.id) {
      return failure("invalid", "Cannot delete the acting user.");
    }

    if (!auth.check("delete", metadata.name)) {
      return failure("denied", "Delete denied.");
    }

    if (!hasRecordKey(metadata, key)) return failure("invalid", "Missing record key.");
    if (!this.#hasRelationalConditions(auth, "delete", metadata)) {
      const row = await this.#entityRepository.find(entityType, key);
      if (!row) return failure("not-found", "Record not found.");
      if (!auth.check("delete", metadata.name, row))
        return failure("denied", "Delete denied.");
    }

    try {
      const isRemoved = await this.#entityRepository.remove(
        entityType,
        key,
        auth.accessibleBy("delete").ofType(metadata.name),
      );
      if (!isRemoved) return failure("denied", "Delete denied.");
      return success(undefined);
    }
    catch (error) {
      return invalidDatabaseInput(error, DATABASE_INPUT_ERRORS.foreignKeyViolation);
    }
  }

  async save(actor: EntityActor, name: string, saveInstruction: SaveEntityInstruction) {
    const entity = await this.#loadAggregateRoot(name, actor);
    if (!entity.ok) return entity;
    const { entityType, auth } = entity.value;
    const metadata = entityType.metadata;
    const action = saveInstruction.action;
    const denied = () => failure("denied", action === "create" ? "Create denied." : "Update denied.");
    if (!auth.check(action, metadata.name)) return denied();
    const { where, fieldPredicates } = this.#savePermissions(auth, metadata, saveInstruction);
    const saved = action === "create"
      ? await this.#entityRepository.createAggregateRoot(
          entityType,
          saveInstruction,
          actor.identity,
          where,
          fieldPredicates,
        )
      : await this.#entityRepository.updateAggregateRoot(
          entityType,
          saveInstruction,
          actor.identity,
          where,
          fieldPredicates,
        );
    if (!saved.ok) return saved.error.kind === "denied" ? denied() : saved;
    return success({ row: saved.value, entityType: metadata });
  }
}
