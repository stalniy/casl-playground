import type { AnyAbility } from '@casl/ability';
import { rulesToAST } from '@casl/ability/extra';
import type { RelationMetadata } from '@ucast/sql';
import { allInterpreters, createSqlInterpreter, sqlite } from '@ucast/sql';
import type { SqlValue } from 'sql.js';
import type { Action, ResourceType, ScenarioId } from '../../app/domain';
import { ruleTarget } from '../../auth/enforcement';

const relations: Record<string, RelationMetadata> = {
  memberships: {
    relatedTable: 'project_memberships',
    ownField: 'id',
    relatedField: 'projectId',
    metadata: {}
  },
};

const toSQLWhere = createSqlInterpreter({
  ...allInterpreters,
  // Mongo's object-array quantifier and SQL EXISTS share the same nested AST.
  elemMatch: allInterpreters.some,
});

export function tableFor(type: ResourceType) {
  return type === 'Project' ? 'projects' : 'workspaces';
}

export function accessibleBy(ability: AnyAbility, scenario: ScenarioId, action: Action, type: ResourceType) {
  const target = ruleTarget(scenario, action, type);
  const ast = rulesToAST(ability, target.action, target.type);
  if (!ast) return { sql: '0 = 1', params: [], ast };
  if (ast.operator === 'and' && Array.isArray(ast.value) && ast.value.length === 0) {
    return { sql: '1 = 1', params: [], ast };
  }
  const [sql, params] = toSQLWhere(ast, {
    ...sqlite,
    alias: tableFor(type),
    metadata: {
      resolveRelation: name => Object.hasOwn(relations, name) ? relations[name] : undefined },
  });
  return { sql, params: params as SqlValue[], ast };
}
