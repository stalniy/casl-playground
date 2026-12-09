import { useCaseIdentities, type Field, type Model, type Orm } from '../app/use-case/types';
import { roles } from '../app/domain';

const environments = {
  drizzle: () => import('virtual:playground-types/drizzle'),
  typeorm: () => import('virtual:playground-types/typeorm'),
  mikro: () => import('virtual:playground-types/mikro'),
  sequelize: () => import('virtual:playground-types/sequelize'),
  objection: () => import('virtual:playground-types/objection'),
  policy: () => import('virtual:playground-types/policy'),
};

type EditorEnvironment = keyof typeof environments;
export const loadEditorTypes = (environment: EditorEnvironment) =>
  environments[environment]().then(module => module.default);

const actions = ['read', 'create', 'update', 'delete', 'manage'] as const;
const fieldTypes: Record<Field['type'], string> = {
  integer: 'number', number: 'number', text: 'string', boolean: 'boolean',
  blob: 'Uint8Array', json: 'unknown', any: 'unknown',
};
const literalUnion = (items: readonly string[]) => items.map(item => JSON.stringify(item)).join(' | ') || 'never';

export const identityFields = {
  id: literalUnion(useCaseIdentities.map(user => user.id)),
  name: literalUnion(useCaseIdentities.map(user => user.name)),
  role: literalUnion([...new Set(useCaseIdentities.map(user => user.role))]),
  tenantId: literalUnion([...new Set(useCaseIdentities.map(user => user.tenantId))]),
};

export function policyDeclarations(models: readonly Model[]) {
  function fieldType(field: Field) {
    return fieldTypes[field.type] + (field.nullable ? ' | null' : '');
  }

  const modelTypes = models.map(model => {
    const fields = model.fields.map(field => [field.name, fieldType(field)] as const);
    const relations = model.relations.flatMap(relation => {
      const target = models.find(candidate => candidate.name === relation.target);
      if (!target) return [];
      const shape = `{ ${target.fields.map(field => `${JSON.stringify(field.name)}: ${fieldType(field)}`).join('; ')} }`;
      return [
        [relation.name, relation.cardinality === 'many' ? `${shape}[]` : `${shape} | null`] as const,
        ...target.fields.map(field => [`${relation.name}.${field.name}`, fieldType(field)] as const),
      ];
    });
    const properties = new Map([...fields, ...relations]);
    const declaration = Array.from(properties, ([name, type]) => `${JSON.stringify(name)}: ${type}`).join('; ');
    return `  ${JSON.stringify(model.name)}: { ${declaration} };`;
  });

  return `
type Action = ${literalUnion(actions)};
interface Models {
${modelTypes.join('\n')}
}
type Subject = keyof Models | 'all';
type Claim = \`\${Action}:\${Subject}\`;
export interface User {
  id: string;
  name: string;
  role: ${literalUnion(roles)};
  tenantId: string;
}
export type Identity = User;
export type RelationshipMode = 'denormalized' | 'sql';
type Operators<T> = {
  $eq?: T; $ne?: T; $in?: T[]; $nin?: T[];
  $gt?: T; $gte?: T; $lt?: T; $lte?: T; $exists?: boolean;
};
type ConditionValue<T> = T extends (infer E)[] ? { $elemMatch?: Conditions<E> }
  : T extends object ? Conditions<T> | Operators<T> : T | Operators<T>;
type Conditions<T> = T extends object ? { [K in keyof T]?: ConditionValue<T[K]> } : never;
type SharedFields = { [K in keyof Models[keyof Models]]: Models[keyof Models][K] };
type FieldsFor<S extends Subject> = S extends 'all' ? SharedFields : Models[Extract<S, keyof Models>];
type Rule = {
  <S extends Subject>(action: Action | Action[], subject: S | S[],
    conditions?: Conditions<FieldsFor<NoInfer<S>>>) : { because(reason: string): void };
  (action: Claim, subject?: 'all') : { because(reason: string): void };
};
type Builder<T extends AnyAbility> = {
  can: Rule;
  cannot: Rule;
  /** Builds the ability. To apply a policy in the playground, call build() with no arguments. */
  build(options?: AbilityOptionsOf<T>): T;
};
export declare const AbilityBuilder: {
  new <T extends AnyAbility = MongoAbility>(factory: typeof Ability | typeof createMongoAbility): Builder<T>;
};
`;
}

export function editorBindings(orm: Orm | undefined, bindings: string[]) {
  return orm ? bindings : [...bindings, 'AbilityBuilder', 'type User', 'type Identity', 'type RelationshipMode'];
}
