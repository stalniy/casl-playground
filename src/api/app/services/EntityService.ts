import type { AnyAbility } from "@casl/ability";
import type {
  Action,
  CreateEntityInstruction,
  Identity,
  Row,
  SaveEntityInstruction,
  ScenarioId,
  UpdateEntityInstruction,
} from "../../../app/domain";
import type { EntitySchemaService } from "./EntitySchemaService";

import { recordKey } from "../../../utils";
import { collectSaveEntityInstructionPaths } from "../../domain/collectSaveEntityInstructionPaths";
import {
  hasRecordKey,
  validateUnchangedBindings,
  validateUnchangedKeys,
  type Entity,
  type EntityType,
} from "../../domain/EntitySchema";
import { failure, success, type DomainError, type Result } from "../../domain/result";
import {
  resolveEmbeddedOperations,
  validateSaveEntityInstruction,
} from "../../domain/validateSaveEntityInstruction";
import { DbAdapter } from "../../infra/db/createDbAdapter";
import { DATABASE_INPUT_ERRORS, invalidDatabaseInput } from "../../infra/db/invalidDatabaseInput";
import {
  combinePredicates,
  matchColumns,
  type EntityPermissionPredicate,
  type EntityPredicate,
  type EntityRepository,
} from "../../infra/repositories/EntityRepository";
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
        allowed: predicate.ofType(entityType, { fields }),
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

  async #getEntityType(name: string) {
    const entitySchema = await this.#entitySchemaService.load();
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
    return await this.#getEntity(entityTypeResult.value, key, authz);
  }

  async #getEntity(entityType: EntityType, key: Row, authz: EntityAuthorizationService) {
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
    const entityTypeResult = await this.#getEntityType(name);
    if (!entityTypeResult.ok) return entityTypeResult;

    return this.#db.transaction((tx) => {
      return this.fork(tx).#saveEntity(entityTypeResult.value, saveInstruction, authz);
    });
  }

  async #saveEntity(
    entityType: EntityType,
    saveInstruction: SaveEntityInstruction,
    authz: EntityAuthorizationService,
  ) {
    const action = saveInstruction.action;
    const denied = () => failure("denied", action === "create" ? "Create denied." : "Update denied.");
    if (!authz.can(action, entityType.name)) return denied();
    const { where, fieldPredicates } = this.#savePermissions(authz, entityType, saveInstruction);

    const savedEntityResult = await this.#saveAggregate(
      entityType,
      saveInstruction,
      authz.identity,
      where,
      fieldPredicates,
    ).catch(error => invalidDatabaseInput(error, DATABASE_INPUT_ERRORS.dataChange));

    if (!savedEntityResult.ok && savedEntityResult.error.kind === "denied") {
      return denied();
    }

    if (!savedEntityResult.ok) {
      return savedEntityResult;
    }

    const key = recordKey(entityType.metadata, savedEntityResult.value.props) as Row;
    return await this.#getEntity(entityType, key, authz);
  }

  async #saveAggregate(
    entityType: EntityType,
    instruction: SaveEntityInstruction,
    user: Identity,
    where: EntityPredicate,
    fieldPredicates: EntityPredicate[],
  ): Promise<Result<Entity, DomainError>> {
    const validation = validateSaveEntityInstruction(entityType, instruction);
    if (!validation.ok) return validation;

    const records = this.#db.getRepository("Entity");
    const writeWhere = combinePredicates(where, fieldPredicates);
    const written = instruction.action === "create"
      ? await createRoot(records, entityType, instruction, user, where, writeWhere)
      : await updateRoot(records, entityType, instruction, where, writeWhere);
    if (!written.ok) return written;

    const { root, expectedBindings } = written.value;
    const metadata = entityType.metadata;
    const bindings = validateUnchangedBindings(metadata, expectedBindings, root.props);
    if (!bindings.ok) return bindings;

    const children = await saveChildren(records, root, instruction, user);
    if (!children.ok) return children;
    const saved = await records.find(root.type, root.props);
    if (!saved) return failure("invalid", `${metadata.name}: Record unavailable.`);
    const finalBindings = validateUnchangedBindings(metadata, expectedBindings, saved.props);
    if (!finalBindings.ok) return finalBindings;
    return success(saved);
  }
}

type SavedRoot = { root: Entity; expectedBindings: Row };

async function createRoot(
  records: EntityRepository,
  entityType: EntityType,
  instruction: CreateEntityInstruction,
  user: Identity | undefined,
  where: EntityPredicate | undefined,
  writeWhere: EntityPredicate | undefined,
): Promise<Result<SavedRoot, DomainError>> {
  const supplied = entityType.withBoundValues(instruction.data ?? {}, user);
  if (!supplied.ok) return supplied;
  const created = await records.create(entityType, supplied.value, writeWhere);
  const root = created && await records.find(created.type, created.props, where);
  if (!root) return failure("denied", `${entityType.name}: Record unavailable.`);
  return success({ root, expectedBindings: supplied.value });
}

async function updateRoot(
  records: EntityRepository,
  entityType: EntityType,
  instruction: UpdateEntityInstruction,
  where: EntityPredicate | undefined,
  writeWhere: EntityPredicate | undefined,
): Promise<Result<SavedRoot, DomainError>> {
  const metadata = entityType.metadata;
  const current = await records.find(entityType, instruction.key, writeWhere);
  if (!current) return failure("denied", `${metadata.name}: Record unavailable.`);
  const supplied = instruction.data ?? {};
  const keys = validateUnchangedKeys(metadata, current.props, supplied, false);
  if (!keys.ok) return keys;
  const bindings = validateUnchangedBindings(metadata, current.props, supplied);
  if (!bindings.ok) return bindings;
  const data = entityType.getUpdateSchema(false).parse(supplied) as Row;
  const updated = await records.update(current.type, current.props, data, writeWhere);
  const root = Object.keys(data).length && updated
    ? await records.find(updated.type, updated.props, where)
    : updated;
  if (!root) return failure("denied", `${metadata.name}: Record unavailable.`);
  const updatedKeys = validateUnchangedKeys(metadata, current.props, root.props, false);
  if (!updatedKeys.ok) return updatedKeys;
  return success({ root, expectedBindings: current.props });
}

async function saveChildren(
  repo: EntityRepository,
  parent: Entity,
  draft: SaveEntityInstruction,
  user?: Identity,
): Promise<Result<void, DomainError>> {
  const children = resolveEmbeddedOperations(parent.type, draft);
  if (!children.ok) return children;
  for (const { embeddedType, operations } of children.value) {
    const child = embeddedType.type;
    const childMetadata = child.metadata;
    const linkEntries = embeddedType.parentLinkEntries(parent.props);
    const link = matchColumns(linkEntries);
    for (const operation of operations) {
      const unavailable = () => failure("invalid", `${childMetadata.name}: Record unavailable.`);
      if (linkEntries.some(([, value]) => value == null)) return unavailable();
      if (operation.action === "delete") {
        if (!await repo.remove(child, operation.key, link)) return unavailable();
        continue;
      }
      let saved: Entity | undefined;
      let current: Entity | undefined;
      let expected: Row;
      if (operation.action === "create") {
        const supplied = child.withBoundValues(operation.data ?? {}, user);
        if (!supplied.ok) return supplied;
        const parentValues = Object.fromEntries(linkEntries);
        const bindings = validateUnchangedBindings(childMetadata, supplied.value, parentValues);
        if (!bindings.ok) return bindings;
        const data = { ...supplied.value, ...parentValues };
        expected = data;
        saved = await repo.create(child, data, link);
      }
      else {
        current = await repo.find(child, operation.key, link);
        if (!current) return unavailable();
        const { type, props } = current;
        expected = props;
        const keys = validateUnchangedKeys(childMetadata, props, operation.data ?? {}, true);
        if (!keys.ok) return keys;
        const bindings = validateUnchangedBindings(childMetadata, props, operation.data ?? {});
        if (!bindings.ok) return bindings;
        const data = child.getUpdateSchema(true).parse(operation.data ?? {}) as Row;
        saved = await repo.update(type, props, data, link);
      }
      if (!saved) return unavailable();
      const linked = await repo.find(saved.type, saved.props, link);
      if (!linked) return unavailable();
      if (current) {
        const keys = validateUnchangedKeys(childMetadata, current.props, linked.props, true);
        if (!keys.ok) return keys;
      }
      const bindings = validateUnchangedBindings(childMetadata, expected, linked.props);
      if (!bindings.ok) return bindings;
      const nested = await saveChildren(repo, linked, operation, user);
      if (!nested.ok) return nested;
    }
  }
  return success(undefined);
}
