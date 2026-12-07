import { SQLite } from '@codemirror/lang-sql';

const statementStart = /^(?:SELECT|WITH|VALUES|INSERT|REPLACE|UPDATE|DELETE)$/;
const clauseStart = /^(?:FROM|WHERE|HAVING|LIMIT|OFFSET|UNION|INTERSECT|EXCEPT|SET|VALUES)$/;

export function formatInspectorSql(sql: string) {
  const { topNode } = SQLite.language.parser.parse(sql);

  function keyword(node: typeof topNode | null) {
    return node?.name === 'Keyword' ? sql.slice(node.from, node.to).toUpperCase() : '';
  }

  function startsQuery(node: typeof topNode | null) {
    while (node?.name === 'LineComment' || node?.name === 'BlockComment') node = node.nextSibling;
    return statementStart.test(keyword(node));
  }

  function formatScope(first: typeof topNode | null, depth: number, query: boolean) {
    let result = '';
    let previous: typeof topNode | null = null;
    let inCondition = !query;
    let inBetween = false;
    for (let node = first; node && node.name !== ')'; node = node.nextSibling) {
      const word = keyword(node);
      const precedingWord = keyword(previous);
      const logicalOperator = word === 'OR' || (word === 'AND' && !inBetween);
      if (word === 'BETWEEN') inBetween = true;
      if (word === 'AND') inBetween = false;

      const afterDistinct = word === 'FROM' && precedingWord === 'DISTINCT';
      const byClause = (word === 'GROUP' || word === 'ORDER') && keyword(node.nextSibling) === 'BY';
      const newClause = query && !afterDistinct && (clauseStart.test(word) || byClause);
      if (newClause) inCondition = word === 'WHERE' || word === 'HAVING';

      const indent = depth + (query && inCondition ? 1 : 0);
      if (previous) {
        const gap = sql.slice(previous.to, node.from);
        if (newClause || node.name === 'Statement' || (inCondition && logicalOperator) ||
            previous.name === 'LineComment' || (node.name === 'LineComment' && gap.includes('\n'))) {
          result += '\n' + '   '.repeat(newClause || node.name === 'Statement' ? depth : indent);
        } else {
          result += gap.includes('\n') ? ' ' : gap;
        }
      }

      if (node.name === 'Statement') {
        const start = node.firstChild;
        result += formatScope(start, depth, startsQuery(start));
      } else if (node.name === 'Parens' && node.lastChild?.name === ')' &&
                 !(previous?.name === 'SpecialVar' && previous.to === node.from)) {
        const start = node.firstChild?.nextSibling ?? null;
        const subquery = startsQuery(start);
        const contents = formatScope(start, indent + 1, subquery);
        result += subquery || contents.includes('\n') || node.lastChild.prevSibling?.name === 'LineComment'
          ? `(\n${'   '.repeat(indent + 1)}${contents}\n${'   '.repeat(indent)})`
          : `(${contents})`;
      } else {
        result += sql.slice(node.from, node.to);
      }
      previous = node;
    }
    return result;
  }

  return formatScope(topNode.firstChild, 0, false) || sql;
}
