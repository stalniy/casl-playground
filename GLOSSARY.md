# Domain glossary

The ubiquitous language of CASL Playground. Use these terms consistently in the application, API, tests, and documentation.

## Playground

- **Session** — An isolated playground experiment identified by a session ID. All scenarios in a session share one database, including its active entity schema and records. Saved policies belong to individual scenarios within the session.
- **Scenario** — A selectable authorization example with its own default policy and optional saved policy. The five scenarios are Claims, Actions / Subjects, RBAC, ABAC, and ReBAC.
- **Application** — The interactive interface generated from the active entity schema, where a learner can switch acting identities and manage records according to the current ability.
- **Restore default** — Restore the selected scenario's default policy while retaining the session's schema and records.
- **Reset session** — Restore the default entity schema, seeds, and policies for the entire session.

See [scenario definitions](src/app/scenarios.ts) and [shared database tests](tests/shared-database.test.ts).

## Authorization

- **Authorization** — Determining whether an acting user may perform an action on a subject, optionally restricted to specific fields.
- **User** — The built-in entity type representing a simulated user. Its required identity fields are `id`, `name`, `role`, and `tenantId`.
- **Acting user (actor)** — The User selected as the identity on whose behalf an action or request is performed. Also referred to as `actor` in field binding declarations.
- **Identity** — The acting user's identifying attributes (`id`, `name`, `role`, and `tenantId`) used to evaluate a policy. The identity selector uses the current User records.
- **Policy** — The TypeScript definition of authorization rules for a scenario, expressed through `defineAbility(user)`. The default policy comes from the scenario definition. A saved policy overrides that default for the session and scenario.
- **Ability** — The CASL object produced by evaluating the effective policy for a particular identity. It is used for authorization checks and database predicates.
- **Rule** — A CASL grant (`can`) or denial (`cannot`) for an action and subject, with optional conditions and field restrictions. Rules are ordered, and higher-priority matching rules determine the outcome of an authorization check.
- **Action** — An operation requested on a subject. The application uses `create`, `read`, `update`, and `delete`. CASL's `manage` action matches any action.
- **Subject** — The target of a CASL rule or authorization check, expressed as a subject type (e.g. `Project`), a concrete record with its attributes, or the wildcard `all`. Root entity type names are used as subject types in the application.
- **Resource** — A record targeted by an authorization check or request. Resource attributes include record fields and declared embedded collections.
- **Condition** — A predicate in a rule that constrains the records matching it, such as `{ tenantId: user.tenantId }` or a relationship condition on `members`.
- **Permission** — An allowance for an action on a subject or field, derived from the acting user's ability. The application uses permissions to control visible data and available actions.
- **Field permission** — Permission to read or change a particular field of a record. Rules can address embedded fields through paths such as `members.role`.
- **Claim** — A capability represented by an action string such as `read:project`, used in the Claims scenario.
- **Role** — A named responsibility or access category used in policy evaluation. The default example defines `viewer`, `projectAdmin`, and `workspaceAdmin`.
- **Tenant** — An organizational scope identified by `tenantId`. Policies can restrict access to records within the acting user's tenant.

### Authorization scenarios

- **Claims** — Access expressed through capabilities such as `read:project` and `manage:workspace`.
- **Actions / Subjects** — Access expressed as action and subject pairs, such as `can("update", "Project")`.
- **RBAC (role-based access control)** — Access determined by roles assigned to users.
- **ABAC (attribute-based access control)** — Access determined by attributes of the acting user and target record, such as matching tenant IDs.
- **ReBAC (relationship-based access control)** — Access determined by relationships between the acting user and records, such as project membership.

See [domain types](src/app/domain.ts), [scenario definitions](src/app/scenarios.ts), and [authorization checks](src/app/inspectAbility.ts).

## Entity schema and records

- **Entity schema** — The collection of entity types, fields, keys, constraints, relationships, embeddings, and field bindings derived from the session's PostgreSQL schema. The application and authorization logic use this metadata.
- **Entity type** — A named definition of records backed by a database table (e.g. `Project` for `projects`). It defines their fields, record key, and relationships.
- **Entity (record)** — An individual instance of an entity type identified by its record key.
- **Field** — A named attribute of an entity. Fields can represent table columns or declared embedded collections.
- **Record key** — The primary-key values identifying a record within its entity type, represented as an object, such as `{ "id": "atlas" }`. A composite key includes all primary-key fields.
- **Relationship** — An association between entity types defined by a foreign key. Related records are referenced through their key values.
- **Aggregate root (root entity)** — An entity through which records and their declared descendants are accessed and saved. Root entity types appear in entity navigation and support direct entity API operations.
- **Embedding** — An explicit parent-table declaration, `@embed(child_table via foreign_key_constraint as field)`, that exposes related child records through a named field on the parent. Each entry selects one foreign key from the child table to the parent; a composite foreign key uses every column pair.
- **Embedded entity (embedded record)** — A record accessed and managed through its enclosing aggregate root. It follows the enclosing root's permissions, including applicable field permissions. Embedded entity types are excluded from standalone entity navigation and operations.
- **Embedded collection** — A group of embedded records exposed through the field alias in an embedding declaration, such as `Project.members`.
- **Field binding** — A declaration such as `@bind("tenantId" = actor.tenantId)` that assigns a field from the acting user's identity on creation. Bound fields are immutable after creation.
- **Draft** — Unsaved changes to an authorization policy, entity schema, seeds, or record form. A draft takes effect when the corresponding Save or Apply operation succeeds.
- **Seeds** — Initial records supplied as JSON collections keyed by table name. They populate the database when an entity schema is applied or a session is reset.
- **Apply** — Activate the draft schema and seeds by replacing the shared schema and records atomically. Saved scenario policies are preserved.
- **Atomic save** — A record save that commits the root and explicit embedded create, update, and delete operations together. An update checks the existing root and targeted fields before writing. The save also checks root access as it writes and reads back the result. Failure rolls back the entire operation.

See [entity schema](src/api/domain/EntitySchema.ts), [schema types](src/app/domain.ts), [schema service](src/api/app/services/EntitySchemaService.ts), and [embedded save tests](tests/embedded-save.test.ts).

## Default example entities

- **Workspace** — A named grouping of projects belonging to a tenant.
- **Project** — A named project belonging to a workspace and tenant, with a status of `active`, `planning`, or `archived` in the default schema.
- **ProjectMembership** — An association between a Project and a User, carrying a role for that project. Its composite key is `projectId` and `userId`. The default schema embeds these records in Project through the `members` field.

See [default entity schema](src/api/infra/seeds/defaultEntitySchema.ts) and [default seeds](src/api/infra/seeds/defaultSeeds.ts).

## Request inspection

- **Request inspector** — The playground interface for examining API requests, responses, and their authorization and database execution traces.
- **Authorization check** — Evaluation of an action against a subject using the acting user's ability, producing an allow or deny decision.
- **Relevant rules** — The rules considered for a particular action and subject type.
- **Matching rule** — The rule that determines the result of a particular authorization check, when one exists.
- **Authorization predicate (SQL filter)** — A parameterized SQL condition derived from the ability that restricts database operations to accessible records or fields.
- **Execution trace** — The ordered record of request execution steps, including identity lookup, authorization checks and predicates, SQL statements with parameters, and the HTTP response status.
- **Replay** — Compose a new request from a previously captured request, with the option to change its inputs or acting identity.

See [ability decisions](src/app/inspectAbility.ts), [authorization predicates](src/api/infra/db/AccessibleRecordsPredicate.ts), and [execution trace types](src/api/app/trace.ts).
