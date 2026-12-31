const statementStart = /^(?:SELECT|WITH|VALUES|INSERT|REPLACE|UPDATE|DELETE)$/;
const clauseStart = /^(?:FROM|WHERE|HAVING|LIMIT|OFFSET|UNION|INTERSECT|EXCEPT|SET|VALUES)$/;

const jsonObjectBuilder = /^JSONB?_BUILD_OBJECT$/;

interface Token {
  text: string;
  from: number;
  to: number;
  kind: "word" | "comment" | "quoted" | "paren" | "other";
  children?: Token[];
}

function scan(sql: string) {
  const scopes: Token[][] = [[]];
  const open: Token[] = [];
  const pattern = new RegExp(
    String.raw`--[^\n]*|\/\*[\s\S]*?\*\/|(\$(?:[A-Za-z_]\w*)?\$)[\s\S]*?\1|\b[Ee]'(?:''|\\[\s\S]|[^'\\])*'?|'(?:''|[^'])*'?|"(?:""|[^"])*"?|\[(?:[^\]]|\]\])*\]?|\b[A-Za-z_][\w$]*\b|[()]|[^\s]`,
    "g",
  );
  for (const match of sql.matchAll(pattern)) {
    const text = match[0];
    const from = match.index;
    if (text === "(") {
      const node: Token = { text, from, to: from + 1, kind: "paren", children: [] };
      scopes.at(-1)!.push(node);
      open.push(node);
      scopes.push(node.children!);
    }
    else if (text === ")" && open.length) {
      open.pop()!.to = from + 1;
      scopes.pop();
    }
    else {
      scopes
        .at(-1)!
        .push({
          text,
          from,
          to: from + text.length,
          kind: /^(?:--|\/\*)/.test(text)
            ? "comment"
            : match[1] || /^(?:[Ee]'|['"[])/.test(text)
              ? "quoted"
              : /^[A-Za-z_]/.test(text)
                ? "word"
                : "other",
        });
    }
  }
  return scopes[0];
}

function keyword(node?: Token) {
  return node?.kind === "word" ? node.text.toUpperCase() : "";
}
function startsQuery(nodes: Token[]) {
  return statementStart.test(keyword(nodes.find(node => node.kind !== "comment")));
}

export function formatInspectorSql(sql: string) {
  const format = (nodes: Token[], depth: number, query: boolean, jsonObject = false): string => {
    let result = "";
    let previous: Token | undefined;
    let inCondition = !query;
    let inBetween = false;
    let jsonSeparators = 0;
    nodes.forEach((node, index) => {
      const word = keyword(node);
      const precedingWord = keyword(previous);
      const logicalOperator = word === "OR" || (word === "AND" && !inBetween);
      if (word === "BETWEEN") inBetween = true;
      if (word === "AND") inBetween = false;
      const byClause = (word === "GROUP" || word === "ORDER") && keyword(nodes[index + 1]) === "BY";
      const newClause
        = query
          && !(word === "FROM" && precedingWord === "DISTINCT")
          && (clauseStart.test(word) || byClause);
      if (newClause) inCondition = word === "WHERE" || word === "HAVING";
      const indent = depth + (query && inCondition ? 1 : 0);
      if (previous) {
        const afterJsonPair = jsonObject && previous.text === "," && jsonSeparators % 2 === 0;
        const gap = sql.slice(previous.to, node.from);
        result
          += newClause
            || afterJsonPair
            || (inCondition && logicalOperator)
            || (previous.kind === "comment" && previous.text.startsWith("--"))
            || (node.kind === "comment" && gap.includes("\n"))
            ? "\n" + "   ".repeat(newClause ? depth : indent)
            : gap.includes("\n")
              ? " "
              : gap;
      }
      if (node.kind === "paren" && node.children) {
        const subquery = startsQuery(node.children);
        const object = node.children.length > 0 && jsonObjectBuilder.test(precedingWord);
        const content = format(node.children, indent + 1, subquery, object);
        const lineComment = node.children.at(-1)?.text.startsWith("--");
        result
          += subquery || object || content.includes("\n") || lineComment
            ? `(\n${"   ".repeat(indent + 1)}${content}\n${"   ".repeat(indent)})`
            : `(${content})`;
      }
      else result += node.text;
      if (jsonObject && node.text === ",") jsonSeparators++;
      previous = node;
    });
    return result;
  };
  const nodes = scan(sql);
  return format(nodes, 0, startsQuery(nodes)) || sql;
}
