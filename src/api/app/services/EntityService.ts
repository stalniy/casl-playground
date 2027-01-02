import { accessDenied, invalidInput, notFound } from "../../domain/errors.ts";
import type {
  Action,
  CreateEntityInstruction,
  Identity,
  Row,
  SaveEntityInstruction,
  UpdateEntityInstruction,
} from "../../../app/domain.ts";
import type { EntitySchemaService } from "./EntitySchemaService.ts";

import { recordKey } from "../../../utils.ts";
import { collectSaveEntityInstructionPaths } from "../../domain/collectSaveEntityInstructionPaths.ts";
import type { Entity, EntityType } from "../../domain/EntitySchema.ts";
import { failure, success, type Result, type ResultError } from "../../domain/result.ts";
import {
  resolveEmbeddedOperations,
  validateSaveEntityInstruction,
} from "../../domain/validateSaveEntityInstruction.ts";
import { DbAdapter } from "../../infra/db/createDbAdapter.ts";
import { invalidDatabaseInput } from "../../infra/db/invalidDatabaseInput.ts";
import {
  combinePredicates,
  matchColumns,
  type EntityPermissionPredicate,
  type EntityPredicate,
  type EntityRepository,
} from "../../infra/repositories/EntityRepository.ts";
import { projectReadableEntity } from "../projectReadableEntity.ts";
import { EntityAuthorizationService } from "./EntityAuthorizationService.ts";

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
    if (!entityType) return failure(invalidInput({ code: "unknown_entity_type", entityType: name, message: "Unknown entity type." }));

    if (entitySchema.isEmbeddedEntity(entityType.name)) {
      return failure(invalidInput({
        code: "direct_embedded_type_access",
        entityType: entityType.name,
        message: "Embedded entities must be accessed through their aggregate root.",
      }));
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
        return failure(invalidInput({
          code: "composite_key_filter",
          fields: metadata.key,
          message: "Filter composite keys by their individual columns.",
        }));
      }
      const column = field === "key" ? metadata.key[0] : field;
      if (!metadata.columns.some(item => item.name === column)) {
        return failure(invalidInput({ code: "unknown_filter_column", column, message: `Unknown filter column: ${column}.` }));
      }
      columnFilters.push([column, values]);
    }
    const records = await this.#db.getRepository("Entity").list(
      entityType,
      authz.accessibleFor("read").ofType(entityType),
      this.#permissions(authz, entityType),
      columnFilters,
    );
    return success(records.map(projectReadableEntity));
  }

  async get(name: string, key: Row, authz: EntityAuthorizationService) {
    const entityTypeResult = await this.#getEntityType(name);
    if (!entityTypeResult.ok) return entityTypeResult;
    return await this.#getEntity(entityTypeResult.value, key, authz, "lookup");
  }

  async #getEntity<Phase extends "lookup" | "after_save">(
    entityType: EntityType,
    key: Row,
    authz: EntityAuthorizationService,
    phase: Phase,
  ) {
    const denied = () => failure(accessDenied({ code: "read_entity", phase, message: `Reading ${entityType.name} denied.` }));

    if (!authz.can("read", entityType.name)) return denied();
    const keyValidation = entityType.validateRecordKey(key);
    if (!keyValidation.ok) return keyValidation;

    const entity = await this.#db.getRepository("Entity").find(
      entityType,
      key,
      authz.accessibleFor("read").ofType(entityType),
      this.#permissions(authz, entityType),
    );
    if (!entity) return denied();
    return success(projectReadableEntity(entity));
  }

  async delete(name: string, key: Row, authz: EntityAuthorizationService) {
    const entityTypeResult = await this.#getEntityType(name);
    if (!entityTypeResult.ok) return entityTypeResult;
    const entityType = entityTypeResult.value;
    const denied = () => failure(accessDenied({ code: "delete_entity", message: `Deleting ${entityType.name} denied.` }));

    if (!authz.can("delete", entityType.name)) return denied();

    const keyValidation = entityType.validateRecordKey(key);
    if (!keyValidation.ok) return keyValidation;

    if (!authz.hasRelationalConditions("delete", entityType)) {
      const entity = await this.#db.getRepository("Entity").find(entityType, key);
      if (!entity) return failure(notFound({ code: "entity", message: `Entity ${entityType.name} has not been found.` }));
      if (!authz.can("delete", entity)) return denied();
    }

    try {
      const isRemoved = await this.#db.getRepository("Entity").remove(
        entityType,
        key,
        authz.accessibleFor("delete").ofType(entityType),
      );
      if (!isRemoved) return denied();
      return success(undefined);
    }
    catch (error) {
      return invalidDatabaseInput(error, { code: "delete_blocked_by_reference" });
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
    if (!authz.can(action, entityType.name)) return saveEntityDenied(action, entityType);
    const { where, fieldPredicates } = this.#savePermissions(authz, entityType, saveInstruction);

    const savedEntityResult = await this.#saveAggregate(
      entityType,
      saveInstruction,
      authz.identity,
      where,
      fieldPredicates,
    ).catch(error => invalidDatabaseInput(error, { code: "entity_save_rejected" }));
    if (!savedEntityResult.ok) return savedEntityResult;

    const key = recordKey(entityType.metadata, savedEntityResult.value.props) as Row;
    return await this.#getEntity(entityType, key, authz, "after_save");
  }

  async #saveAggregate(
    entityType: EntityType,
    instruction: SaveEntityInstruction,
    identity: Identity,
    where: EntityPredicate,
    fieldPredicates: EntityPredicate[],
  ) {
    const validation = validateSaveEntityInstruction(entityType, instruction);
    if (!validation.ok) return validation;

    const entityRepository = this.#db.getRepository("Entity");
    const saveWhere = combinePredicates(where, fieldPredicates);
    const saveResult = instruction.action === "create"
      ? await createRoot(entityRepository, entityType, instruction, identity, where, saveWhere)
      : await updateRoot(entityRepository, entityType, instruction, where, saveWhere);
    if (!saveResult.ok) return saveResult;

    const { root, expectedBindings } = saveResult.value;
    const validateBindingsResult = entityType.validateUnchangedBindings(
      expectedBindings,
      root.props,
    );
    if (!validateBindingsResult.ok) return validateBindingsResult;

    const saveChildrenResult = await saveChildren(entityRepository, root, instruction, identity);
    if (!saveChildrenResult.ok) return saveChildrenResult;

    const readBackResult = await entityRepository.find(root.type, root.props);
    if (!readBackResult) return failure(invalidInput({
      code: "saved_root_unavailable",
      entity: entityType.name,
      message: `${entityType.name}: aggregate root is unavailable after save.`,
    }));

    const finalBindings = entityType.validateUnchangedBindings(
      expectedBindings,
      readBackResult.props,
    );
    if (!finalBindings.ok) return finalBindings;

    return success(readBackResult);
  }
}

function saveEntityDenied(action: SaveEntityInstruction["action"], entityType: EntityType) {
  return failure(accessDenied({
    code: "save_entity",
    action,
    message: `${action === "create" ? "Creating" : "Updating"} ${entityType.name} denied.`,
  }));
}

async function createRoot(
  entityRepository: EntityRepository,
  entityType: EntityType,
  instruction: CreateEntityInstruction,
  identity: Identity | undefined,
  where: EntityPredicate | undefined,
  writeWhere: EntityPredicate | undefined,
) {
  const supplied = entityType.withBoundValues(instruction.data ?? {}, identity);
  if (!supplied.ok) return supplied;

  const created = await entityRepository.create(entityType, supplied.value, writeWhere);
  const root = created
    ? await entityRepository.find(created.type, created.props, where)
    : undefined;
  if (!root) return saveEntityDenied("create", entityType);

  return success({ root, expectedBindings: supplied.value });
}

async function updateRoot(
  entityRepository: EntityRepository,
  entityType: EntityType,
  instruction: UpdateEntityInstruction,
  where: EntityPredicate | undefined,
  saveWhere: EntityPredicate | undefined,
) {
  const current = await entityRepository.find(entityType, instruction.key, saveWhere);
  if (!current) return saveEntityDenied("update", entityType);

  const supplied = instruction.data ?? {};
  const keys = entityType.validateUnchangedKeys(current.props, supplied);
  if (!keys.ok) return keys;

  const bindings = entityType.validateUnchangedBindings(current.props, supplied);
  if (!bindings.ok) return bindings;

  const data = entityType.getUpdateSchema().parse(supplied) as Row;
  const updated = await entityRepository.update(current.type, current.props, data, saveWhere);
  const root = Object.keys(data).length && updated
    ? await entityRepository.find(updated.type, updated.props, where)
    : updated;
  if (!root) return saveEntityDenied("update", entityType);

  const updatedKeys = entityType.validateUnchangedKeys(current.props, root.props);
  if (!updatedKeys.ok) return updatedKeys;

  return success({ root, expectedBindings: current.props });
}

type EmbeddedRecordUnavailableReason =
  | "missing_parent_link"
  | "delete_not_applied"
  | "not_under_parent"
  | "save_not_applied"
  | "not_linked_after_save";

type SaveChildrenError =
  | ResultError<ReturnType<typeof resolveEmbeddedOperations>>
  | ResultError<ReturnType<EntityType["withBoundValues"]>>
  | ResultError<ReturnType<EntityType["validateUnchangedKeys"]>>
  | ReturnType<typeof invalidInput<{
    code: "embedded_record_unavailable";
    entity: string;
    reason: EmbeddedRecordUnavailableReason;
    message: string;
  }>>;

async function saveChildren(
  repo: EntityRepository,
  parent: Entity,
  saveInstruction: SaveEntityInstruction,
  identity?: Identity,
): Promise<Result<void, SaveChildrenError>> {
  const children = resolveEmbeddedOperations(parent.type, saveInstruction);
  if (!children.ok) return children;

  for (const { embeddedType, operations } of children.value) {
    if (!operations.length) continue;

    const { type: childEntityType, foreignKey } = embeddedType;
    const linkEntries = embeddedType.parentLinkEntries(parent.props);
    if (linkEntries.some(([, value]) => value == null)) {
      return embeddedEntityUnvailable(childEntityType, "missing_parent_link");
    }

    const linkWhere = matchColumns(linkEntries);

    for (const operation of operations) {
      if (operation.action === "delete") {
        const deleted = await repo.remove(childEntityType, operation.key, linkWhere);
        if (!deleted) return embeddedEntityUnvailable(childEntityType, "delete_not_applied");
        continue;
      }

      let saved: Entity | undefined;
      let current: Entity | undefined;
      let expected: Row;
      if (operation.action === "create") {
        const supplied = childEntityType.withBoundValues(operation.data ?? {}, identity);
        if (!supplied.ok) return supplied;

        const parentValues = Object.fromEntries(linkEntries);
        const bindings = childEntityType.validateUnchangedBindings(supplied.value, parentValues);
        if (!bindings.ok) return bindings;

        const data = { ...supplied.value, ...parentValues };
        expected = data;
        saved = await repo.create(childEntityType, data, linkWhere);
      }
      else {
        current = await repo.find(childEntityType, operation.key, linkWhere);
        if (!current) return embeddedEntityUnvailable(childEntityType, "not_under_parent");

        const { type, props } = current;
        expected = props;
        const supplied = operation.data ?? {};
        const keys = childEntityType.validateUnchangedKeys(props, supplied, foreignKey);
        if (!keys.ok) return keys;

        const bindings = childEntityType.validateUnchangedBindings(props, supplied);
        if (!bindings.ok) return bindings;

        const data = childEntityType.getUpdateSchema(foreignKey).parse(supplied) as Row;
        saved = await repo.update(type, props, data, linkWhere);
      }
      if (!saved) return embeddedEntityUnvailable(childEntityType, "save_not_applied");

      const linked = await repo.find(saved.type, saved.props, linkWhere);
      if (!linked) return embeddedEntityUnvailable(childEntityType, "not_linked_after_save");

      if (current) {
        const keys = childEntityType.validateUnchangedKeys(current.props, linked.props, foreignKey);
        if (!keys.ok) return keys;
      }

      const bindings = childEntityType.validateUnchangedBindings(expected, linked.props);
      if (!bindings.ok) return bindings;

      const nested = await saveChildren(repo, linked, operation, identity);
      if (!nested.ok) return nested;
    }
  }

  return success(undefined);
}

function embeddedEntityUnvailable(
  embeddedEntityType: EntityType,
  reason: EmbeddedRecordUnavailableReason,
) {
  return failure(invalidInput({
    code: "embedded_record_unavailable",
    entity: embeddedEntityType.name,
    reason,
    message: `${embeddedEntityType.name}: entity unavailable.`,
  }));
}
