import type { AnyAbility } from "@casl/ability";
import type { Action, Identity, Row, SaveEntityInstruction, ScenarioId } from "../../../app/domain";
import { DomainError, failure, Result, success } from "../../domain/result";
import type { EntityPermissionPredicate } from "../../infra/repositories/EntityRepository";
import type { EntitySchemaService } from "./EntitySchemaService";

import { recordKey } from "../../../utils";
import { collectSaveEntityInstructionPaths } from "../../domain/collectSaveEntityInstructionPaths";
import { Entity, hasRecordKey, type EntityType } from "../../domain/EntitySchema";
import { DbAdapter } from "../../infra/db/createDbAdapter";
import { DATABASE_INPUT_ERRORS, invalidDatabaseInput } from "../../infra/db/invalidDatabaseInput";
import { EntityAuthorizationService } from "./EntityAuthorizationService";

export interface EntityActor {
  identity: Identity;
  scenarioId: ScenarioId;
  ability: AnyAbility;
}

export class EntityService {
  readonly #db: DbAdapter;
  readonly #entitySchemaService: EntitySchemaService;

  constructor(
    db: DbAdapter,
    entitySchemaService: EntitySchemaService,
  ) {
    this.#db = db;
    this.#entitySchemaService = entitySchemaService;
  }

  fork(db: DbAdapter): EntityService {
    return new EntityService(db, this.#entitySchemaService.fork(db));
  }

  #getEntityPermissions(
    authz: EntityAuthorizationService,
    action: Action,
    entityType: EntityType,
    paths: string[],
  ): EntityPermissionPredicate {
    const predicate = authz.accessibleFor(action);
    const allowed = predicate.ofType(entityType);
    const groups = authz.getAffectedFieldsGroupsByAccess(action, entityType, paths);

    return {
      allowed,
      fieldAllowanceByDefault: predicate.ofType(entityType, { nonRestrictedFields: true }),
      fieldGroups: groups.map(fields => ({
        fields,
        allowed: predicate.ofType(entityType, { field: fields[0] }),
      })),
    };
  }

  #savePermissions(
    authz: EntityAuthorizationService,
    entityType: EntityType,
    saveInstruction: SaveEntityInstruction,
  ) {
    const action = saveInstruction.action;
    if (!authz.hasFieldRestrictions(action, entityType)) {
      return {
        where: authz.accessibleFor(action).ofType(entityType),
        fieldPredicates: [],
      };
    }

    const paths = collectSaveEntityInstructionPaths(saveInstruction);
    const predicates = this.#getEntityPermissions(authz, action, entityType, paths);
    const fieldPredicates = predicates.fieldGroups.map(group => group.allowed);
    const scopedPaths = new Set(predicates.fieldGroups.flatMap(group => group.fields));
    if (predicates.fieldAllowanceByDefault !== predicates.allowed
      && paths.some(path => !scopedPaths.has(path))) {
      fieldPredicates.push(predicates.fieldAllowanceByDefault);
    }
    return { where: predicates.allowed, fieldPredicates };
  }

  #permissions(
    authz: EntityAuthorizationService,
    entityType: EntityType,
  ) {
    return {
      read: this.#getEntityPermissions(authz, "read", entityType, entityType.fieldPaths()),
      update: this.#getEntityPermissions(authz, "update", entityType, entityType.fieldPaths(true)),
      delete: {
        allowed: authz.accessibleFor("delete").ofType(entityType),
      },
    };
  }

  async #getEntityType(name: string, tx?: DbAdapter) {
    const entitySchemaService = tx ? this.#entitySchemaService.fork(tx) : this.#entitySchemaService;
    const entitySchema = await entitySchemaService.load();
    const entityType = entitySchema.getEntityType(name);
    if (!entityType) return failure("invalid", "Unknown entity.");

    if (entitySchema.isEmbeddedEntity(entityType.metadata.name)) {
      return failure("invalid", "Embedded records must be accessed through their aggregate root.");
    }
    return success(entityType);
  }

  async list(
    name: string,
    authz: EntityAuthorizationService,
    filters: Record<string, string[]> = {},
  ) {
    const entityTypeResult = await this.#getEntityType(name);
    if (!entityTypeResult.ok) return entityTypeResult;
    const entityType = entityTypeResult.value;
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
    const records = await this.#db.getRepository("Entity").list(
      entityType,
      authz.accessibleFor("read").ofType(entityType),
      this.#permissions(authz, entityType),
      columnFilters,
    );
    return success(records);
  }

  async get(name: string, key: Row, authz: EntityAuthorizationService) {
    const entityTypeResult = await this.#getEntityType(name);
    if (!entityTypeResult.ok) return entityTypeResult;
    const entityType = entityTypeResult.value;
    const metadata = entityType.metadata;

    if (!authz.can("read", metadata.name)) return failure("denied", "Read denied.");
    if (!hasRecordKey(metadata, key)) return failure("invalid", "Missing record key.");

    const record = await this.#db.getRepository("Entity").find(
      entityType,
      key,
      authz.accessibleFor("read").ofType(entityType),
      this.#permissions(authz, entityType),
    );
    if (!record) return failure("denied", "Read denied.");
    return success(record);
  }

  async delete(name: string, key: Row, authz: EntityAuthorizationService) {
    const entityTypeResult = await this.#getEntityType(name);
    if (!entityTypeResult.ok) return entityTypeResult;
    const entityType = entityTypeResult.value;
    const metadata = entityType.metadata;

    if (!authz.can("delete", metadata.name)) {
      return failure("denied", "Delete denied.");
    }

    if (!hasRecordKey(metadata, key)) return failure("invalid", "Missing record key.");
    if (!authz.hasRelationalConditions("delete", entityType)) {
      const record = await this.#db.getRepository("Entity").find(entityType, key);
      if (!record) return failure("not-found", "Record not found.");
      if (!authz.can("delete", record)) return failure("denied", "Delete denied.");
    }

    try {
      const isRemoved = await this.#db.getRepository("Entity").remove(
        entityType,
        key,
        authz.accessibleFor("delete").ofType(entityType),
      );
      if (!isRemoved) return failure("denied", "Delete denied.");
      return success(undefined);
    }
    catch (error) {
      return invalidDatabaseInput(error, DATABASE_INPUT_ERRORS.foreignKeyViolation);
    }
  }

  async save(
    name: string,
    saveInstruction: SaveEntityInstruction,
    authz: EntityAuthorizationService,
  ) {
    return this.#db.transaction((tx) => {
      return this.fork(tx).#saveOutsideTransaction(name, saveInstruction, authz);
    });
  }

  async #saveOutsideTransaction(
    name: string,
    saveInstruction: SaveEntityInstruction,
    authz: EntityAuthorizationService,
  ) {
    const entityTypeResult = await this.#getEntityType(name);
    if (!entityTypeResult.ok) return entityTypeResult;
    const entityType = entityTypeResult.value;

    const action = saveInstruction.action;
    const denied = () => failure("denied", action === "create" ? "Create denied." : "Update denied.");
    if (!authz.can(action, entityType.metadata.name)) return denied();
    const { where, fieldPredicates } = this.#savePermissions(authz, entityType, saveInstruction);

    let savedEntityResult: Result<Entity, DomainError>;
    if (action === "create") {
      savedEntityResult = await this.#db.getRepository("Entity").createAggregateRoot(
        entityType,
        saveInstruction,
        authz.identity,
        where,
        fieldPredicates,
      );
    }
    else {
      savedEntityResult = await this.#db.getRepository("Entity").updateAggregateRoot(
        entityType,
        saveInstruction,
        authz.identity,
        where,
        fieldPredicates,
      );
    }

    if (!savedEntityResult.ok && savedEntityResult.error.kind === "denied") {
      return denied();
    }

    if (!savedEntityResult.ok) {
      return savedEntityResult;
    }

    const key = recordKey(entityType.metadata, savedEntityResult.value.props) as Row;
    return await this.get(name, key, authz);
  }
}
