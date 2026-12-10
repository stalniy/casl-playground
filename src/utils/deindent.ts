export function deindent(strings: TemplateStringsArray, ...values: unknown[]) {
  if (strings[0] !== '\\n' && strings[1] !== '\\n') {
    throw new Error(`deindent expects string to start with newline`);
  }
  const newLineIndex = strings[0].search(/\n/);
  const tabSize = strings[0].slice(newLineIndex + 1).search(/[^\n\r ]/, )
  console.log()
  console.log(newLineIndex);
}

deindent`

  test
    me
    here
  again
`
