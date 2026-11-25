// Shared bounded grammar for the field and flame editors. Each renderer supplies
// its variable/function vocabulary and its own numerical backend.
export function parseScalar(source, variables, signatures) {
  if (typeof source !== 'string' || !source.trim() || source.length > 480)
    throw new Error('Use an expression of 1–480 characters.');
  const input = source.trim(),
    tokens = [];
  const token = /\s*([0-9]*\.?[0-9]+(?:[eE][+-]?[0-9]+)?|[a-zA-Z][a-zA-Z0-9]*|[+\-*/(),])/y;
  let column = 0;
  while (column < input.length) {
    token.lastIndex = column;
    const match = token.exec(input);
    if (!match) throw new Error('Unexpected character at position ' + (column + 1) + '.');
    tokens.push(match[1]);
    column = token.lastIndex;
    if (tokens.length > 128) throw new Error('Expressions support up to 128 tokens.');
  }
  let i = 0;
  const take = () => tokens[i++];
  function requireToken(expected) {
    if (take() !== expected) throw new Error('Expected ' + expected + ' in expression.');
  }
  function atom() {
    const name = take();
    if (name === '-') return ['neg', atom()];
    if (name === '+') return atom();
    if (name === '(') {
      const node = expression();
      requireToken(')');
      return node;
    }
    if (variables.includes(name)) return [name];
    if (Object.hasOwn(signatures, name)) {
      requireToken('(');
      const args = [];
      for (let k = 0; k < signatures[name]; k++) {
        if (k) requireToken(',');
        args.push(expression());
      }
      requireToken(')');
      return [name, ...args];
    }
    const value = Number(name);
    if (name === undefined || !Number.isFinite(value) || Math.abs(value) > 10000)
      throw new Error(
        'Expected a number up to 10000, ' +
          variables.join(', ') +
          ' or a supported function; found ' +
          (name ?? 'end of input') +
          '.',
      );
    return ['number', value];
  }
  function product() {
    let left = atom();
    while (tokens[i] === '*' || tokens[i] === '/') {
      const op = take();
      left = [op, left, atom()];
    }
    return left;
  }
  function expression() {
    let left = product();
    while (tokens[i] === '+' || tokens[i] === '-') {
      const op = take();
      left = [op, left, product()];
    }
    return left;
  }
  const tree = expression();
  if (i !== tokens.length) throw new Error('Unexpected token ' + tokens[i] + '.');
  return tree;
}
