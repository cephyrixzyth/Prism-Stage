// WDL/eel2/eel2.y: unary '+' returns its operand. An assignment is an expression
// and its right operand can itself be an assignment. Converter 0.1.2 accepts an
// assignment in an if() branch but not as the immediate value of another assignment.
// https://github.com/justinfrankel/WDL/blob/6a67ec5788ca6ee252b19cd8071796db49d763a7/WDL/eel2/eel2.y#L147-L215
const fields =
  /^([ \t]*((?:per_frame_init|per_frame|per_pixel)_|(?:shape|wave)_\d+_(?:init|per_frame|per_point)_?)\d+[ \t]*=[ \t]*`*)(.*)$/i;
const lex =
  /\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|\s+|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|(?:0x[\da-f]+|(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)|[a-z_$][\w$]*|(?:<<=|>>=|===|!==|==|!=|<=|>=|\+=|-=|\*=|\/=|%=|\^=|\|=|&=|\|\||&&|<<|>>|\+\+|--)|[\s\S]/gi;
const identifier = /^[a-z_]\w*$/i;
const assignment = /^(?:=|[+*/%^&|-]=)$/;
const beforeOperand = /^(?:[=(\[,;?:]|[!~+*/%^&|<>-]=?|==|!=|===|!==|&&|\|\||<<|>>|<<=|>>=)$/;
const isTrivia = (s) => /^\s|^\/\/|^\/\*/.test(s);

function normalizeEquations(text) {
  const tokens = [];
  for (const m of text.matchAll(lex)) {
    if (!isTrivia(m[0])) tokens.push({ s: m[0], pos: m.index });
  }
  const count = tokens.length;
  // Match nested calls once, including buffer subscripts containing function calls.
  const closes = new Map(),
    stack = [];
  for (let i = 0; i < count; i++) {
    const s = tokens[i].s;
    if (s === '(' || s === '[') stack.push(i);
    if (s === ')' || s === ']') {
      const opening = stack.pop();
      if (opening === undefined || tokens[opening].s !== (s === ')' ? '(' : '[')) return text;
      closes.set(opening, i);
    }
  }
  if (stack.length) return text;
  // First argument/statement boundary at the same nesting level.
  const end = new Int32Array(count + 1);
  end[count] = count;
  for (let i = count - 1; i >= 0; i--) {
    const s = tokens[i].s;
    end[i] = [';', ',', ')', ']'].includes(s) ? i : end[(closes.get(i) ?? i) + 1];
  }
  const open = new Set(),
    close = new Map(),
    omit = new Set();
  function wrapBranch(start, last) {
    open.add(start);
    close.set(last, (close.get(last) ?? 0) + 1);
  }
  for (let i = 0; i < count; i++) {
    const s = tokens[i].s;
    if (s === '+' && (i === 0 || beforeOperand.test(tokens[i - 1].s))) omit.add(i);
    if (!assignment.test(s) || !identifier.test(tokens[i + 1]?.s ?? '')) continue;
    const start = i + 1;
    let innerEquals = start + 1;
    if (/^g?megabuf$/i.test(tokens[start].s) && tokens[innerEquals]?.s === '(')
      innerEquals = closes.get(innerEquals) + 1;
    if (!assignment.test(tokens[innerEquals]?.s ?? '')) continue;
    const after = end[innerEquals + 1];
    if (after === innerEquals + 1) continue;
    // a=b=expr -> a=if(1,b=expr,0). The converter emits a single nested
    // assignment. A random right operand or an indexed lvalue is evaluated once.
    wrapBranch(start, after - 1);
  }
  // 0.1.2 also omits the JavaScript separator after a standalone arithmetic
  // statement, merging it with the next statement. A constant branch emits the
  // separator and evaluates the original expression once, including function calls.
  let start = 0,
    arithmetic = false,
    writes = false;
  for (let i = 0; i <= count; i++) {
    const s = tokens[i]?.s;
    if (i === count || s === ';') {
      if (arithmetic && !writes && start < i) wrapBranch(start, i - 1);
      start = i + 1;
      arithmetic = false;
      writes = false;
    } else if (closes.has(i)) i = closes.get(i);
    else if (assignment.test(s)) writes = true;
    else if (i > start && /^[+*/%^-]$/.test(s)) arithmetic = true;
  }
  if (!open.size && !omit.size) return text;
  const out = [];
  let last = 0;
  for (let i = 0; i < count; i++) {
    const { s, pos } = tokens[i];
    out.push(
      text.slice(last, pos),
      open.has(i) ? 'if(1,' : '',
      omit.has(i) ? '' : s,
      ',0)'.repeat(close.get(i) ?? 0),
    );
    last = pos + s.length;
  }
  return out.join('') + text.slice(last);
}

export function normalizeEelSource(source) {
  // The upstream converter joins each equation program in source order.
  // Preserve its numbered fields, line endings, comments and every shader byte.
  const rows = source.split('\n'),
    groups = new Map();
  for (let i = 0; i < rows.length; i++) {
    const raw = rows[i].endsWith('\r') ? rows[i].slice(0, -1) : rows[i];
    const m = fields.exec(raw);
    if (!m) continue;
    const key = m[2].toLowerCase(),
      group = groups.get(key) ?? [];
    group.push({ index: i, prefix: m[1], code: m[3], cr: raw.length !== rows[i].length });
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    const original = group.map((v) => v.code).join('\n');
    const normalized = normalizeEquations(original);
    if (normalized === original) continue;
    const lines = normalized.split('\n');
    group.forEach(({ index, prefix, cr }, i) => {
      rows[index] = prefix + lines[i] + (cr ? '\r' : '');
    });
  }
  return rows.join('\n');
}
