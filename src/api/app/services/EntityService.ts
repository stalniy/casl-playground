import type { AnyAbility } from "@casl/ability";
import { failure, success } from "../../domain/result";
import type { Action, EntityType, Identity, SaveEntityInstruction, Row, ScenarioId } from "../../../app/domain";
import { ruleTarget } from "../../../app/inspectAbility";
import { EntityRepository } from "../../infra/repositories/EntityRepository";
import { traceAuthorization } from "../traceAuthorization";
import type { ExecutionTrace } from "../trace";
import type { DbAdapter } from "../../infra/db/createDbAdapter";
import type { EntitySchemaService } from "./EntitySchemaService";

import { hasRecordKey, type EntitySchema } from "../../domain/EntitySchema";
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
  readonly #db: DbAdapter;
  readonly #entitySchemaService: EntitySchemaService;
  readonly #trace: ExecutionTrace;

  constructor(db: DbAdapter, entitySchemaService: EntitySchemaService, trace: ExecutionTrace) {
    this.#db = db;
    this.#entitySchemaService = entitySchemaService;
    this.#trace = trace;
  }

  #hasRelationalConditions(auth: EntityAuthorization, action: Action, entity: EntityType) {
    const { scenarioId, ability } = auth;
    const target = ruleTarget(scenarioId, action, entity.name);
    return ability.rulesFor(target.action, target.type).some(rule =>
      JSON.stringify(rule.conditions)?.includes("\"$elemMatch\":"));
  }

  #fieldPermissions(
    auth: EntityAuthorization,
    action: Action,
    entity: EntityType,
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
    entity: EntityType,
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
    entity: EntityType,
    entitySchema: EntitySchema,
  ) {
    return {
      read: this.#fieldPermissions(auth, "read", entity, entitySchema.getFieldPaths(entity)),
      update: this.#fieldPermissions(
        auth,
        "update",
        entity,
        entitySchema.getFieldPaths(entity, true),
      ),
      delete: { allowed: auth.accessibleBy("delete").ofType(entity.name) },
    };
  }

  async #loadAggregateRoot(name: string, actor: EntityActor) {
    const entitySchema = await this.#entitySchemaService.load();
    const { scenarioId, ability } = actor;
    const entityType = entitySchema.getEntityType(name);
    if (!entityType) return failure("invalid", "Unknown entity.");

    if (entitySchema.isEmbeddedEntity(entityType.name)) {
      return failure("invalid", "Embedded records must be accessed through their aggregate root.");
    }
    return success({
      entitySchema,
      entityType,
      auth: {
        ...traceAuthorization(scenarioId, this.#trace, entitySchema, ability),
        scenarioId,
        ability,
      },
      entityRepository: new EntityRepository(this.#db, entitySchema),
    });
  }

  async list(actor: EntityActor, name: string, filters: Record<string, string[]> = {}) {
    const entity = await this.#loadAggregateRoot(name, actor);
    if (!entity.ok) return entity;
    const { entityRepository, entitySchema, entityType, auth } = entity.value;
    const columnFilters: [string, string[]][] = [];
    for (const [field, values] of Object.entries(filters)) {
      if (field === "key" && entityType.key.length !== 1) {
        return failure("invalid", "Filter composite keys by their individual columns.");
      }
      const column = field === "key" ? entityType.key[0] : field;
      if (!entityType.columns.some(item => item.name === column)) {
        return failure("invalid", `Unknown filter column: ${column}.`);
      }
      columnFilters.push([column, values]);
    }
    const rows = await entityRepository.list(
      entityType,
      auth.accessibleBy("read").ofType(entityType.name),
      this.#permissions(auth, entityType, entitySchema),
      columnFilters,
    );
    return success({ rows, entityType, entitySchema });
  }

  async get(actor: EntityActor, name: string, key: Row) {
    const entity = await this.#loadAggregateRoot(name, actor);
    if (!entity.ok) return entity;
    const { entityRepository, entitySchema, entityType, auth } = entity.value;
    if (!auth.check("read", entityType.name)) {
      return failure("denied", "Read denied.");
    }

    if (!hasRecordKey(entityType, key)) return failure("invalid", "Missing record key.");
    const row = await entityRepository.find(
      entityType,
      key,
      auth.accessibleBy("read").ofType(entityType.name),
      this.#permissions(auth, entityType, entitySchema),
    );
    if (!row) return failure("denied", "Read denied.");
    return success({ row, entityType, entitySchema });
  }

  async delete(actor: EntityActor, name: string, key: Row) {
    const entity = await this.#loadAggregateRoot(name, actor);
    if (!entity.ok) return entity;
    const { entityRepository, entityType, auth } = entity.value;
    if (entityType.table === "users" && key.id != null && String(key.id) === actor.identity.id) {
      return failure("invalid", "Cannot delete the acting user.");
    }

    if (!auth.check("delete", entityType.name)) {
      return failure("denied", "Delete denied.");
    }

    if (!hasRecordKey(entityType, key)) return failure("invalid", "Missing record key.");
    if (!this.#hasRelationalConditions(auth, "delete", entityType)) {
      const row = await entityRepository.find(entityType, key);
      if (!row) return failure("not-found", "Record not found.");
      if (!auth.check("delete", entityType.name, row))
        return failure("denied", "Delete denied.");
    }

    try {
      const isRemoved = await entityRepository.remove(
        entityType,
        key,
        auth.accessibleBy("delete").ofType(entityType.name),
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
    const { entityRepository, entityType, auth } = entity.value;
    const action = saveInstruction.action;
    const denied = () => failure("denied", action === "create" ? "Create denied." : "Update denied.");
    if (!auth.check(action, entityType.name)) return denied();
    const { where, fieldPredicates } = this.#savePermissions(auth, entityType, saveInstruction);
    const saved = action === "create"
      ? await entityRepository.createAggregateRoot(
          entityType,
          saveInstruction,
          actor.identity,
          where,
          fieldPredicates,
        )
      : await entityRepository.updateAggregateRoot(
          entityType,
          saveInstruction,
          actor.identity,
          where,
          fieldPredicates,
        );
    if (!saved.ok) return saved.error.kind === "denied" ? denied() : saved;
    return success({ row: saved.value, entityType });
  }
}
