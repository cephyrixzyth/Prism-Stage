// Instrument only the loop shapes produced by the pinned EEL converter. Budgets
// are shared by the preset, waves, shapes and mesh callbacks for one deck stage.
export const initLoopLimit = 65536,
  frameLoopLimit = 16384;
const singleFrameLoopLimit = 4096;
// Native nseel_asm_repeat clamps a rounded count to NSEEL_LOOPFUNC_SUPPORT_MAXLEN.
const nativeLoopLimit = 1048576;
const bulkCellLimit = 2 * nativeLoopLimit;
const slot = Symbol.for('prism.milkdrop.counted-loop-budget');
const emittedBinding = 'globalThis[Symbol.for("prism.milkdrop.counted-loop-budget")]';
function countIterations(value) {
  if (!Number.isFinite(value) || value <= 0) return 0;
  const base = Math.floor(value);
  return value - base === 0.5 ? base + (base % 2) : Math.round(value);
}
function exceeded(message) {
  const error = Error(message);
  error.code = 'PRISM_EEL_BUDGET';
  throw error;
}
export function withLoopBudget(limited, limit, stage, run, now = () => performance.now()) {
  if (!limited) return run();
  const previous = globalThis[slot];
  // Measure equation execution only. Shader compilation or a GPU readback can
  // stall elsewhere in visualizer.loadPreset()/render() on software renderers.
  const maxMs = stage === 'initialization' ? 150 : 25;
  const singleLimit = stage === 'frame' ? Math.min(singleFrameLoopLimit, limit) : limit;
  let started = 0,
    usedMs = 0,
    remaining = limit,
    cells = bulkCellLimit,
    depth = 0;
  function enforceTime(elapsed, part) {
    if (elapsed > maxMs)
      exceeded(
        'MilkDrop EEL ' +
          stage +
          ' exceeded ' +
          maxMs +
          ' ms of equation execution per deck (' +
          part +
          ').',
      );
  }
  const budget = {
    count(value, part) {
      const size = countIterations(value);
      if (size > singleLimit)
        exceeded(
          'MilkDrop EEL ' +
            stage +
            ' exceeded ' +
            singleLimit +
            ' counted iterations in one loop (' +
            part +
            ').',
        );
      return size;
    },
    enter() {
      if (depth++ === 0) started = now();
    },
    checkTime(part) {
      enforceTime(usedMs + now() - started, part);
    },
    leave(part) {
      if (--depth === 0) {
        usedMs += now() - started;
        enforceTime(usedMs, part);
      }
    },
    step(part, priorConditionalIterations = 0) {
      if (priorConditionalIterations >= singleLimit)
        exceeded(
          'MilkDrop EEL ' +
            stage +
            ' exceeded ' +
            singleLimit +
            ' conditional iterations in one loop (' +
            part +
            ').',
        );
      if (--remaining < 0)
        exceeded(
          'MilkDrop EEL ' +
            stage +
            ' exceeded ' +
            limit +
            ' counted iterations per deck (' +
            part +
            ').',
        );
      if (remaining % 64 === 0) this.checkTime(part);
    },
    clear(a, buffers, count, part) {
      cells -= buffers.length * count;
      if (cells < 0)
        exceeded(
          'MilkDrop EEL ' +
            stage +
            ' exceeded ' +
            bulkCellLimit +
            ' buffer-clear cells per deck (' +
            part +
            ').',
        );
      for (const key of buffers) {
        const buf = a[key];
        if (!Array.isArray(buf))
          throw Error('Unexpected MilkDrop EEL ' + key + ' storage in ' + part + '.');
        if (buf.length < count) buf.length = count;
        for (let pos = 0; pos < count; pos += 8192) {
          this.checkTime(part);
          buf.fill(0, pos, Math.min(count, pos + 8192));
        }
      }
      return count;
    },
  };
  globalThis[slot] = budget;
  try {
    return run();
  } finally {
    if (previous === undefined) delete globalThis[slot];
    else globalThis[slot] = previous;
  }
}

// An exact specialization of the shipped contiguous zeroing idiom. The literal
// zero start, same index for every write, zero writes, and final +1 are required.
// No adjacent or nested user expressions are discarded; expose the final cursor.
const clearLoop =
  /a\['(\w+)'\]=0;\s*for\(var (mdparser_idx\d+)=0;\2<(\d+);\2\+\+\)\{a\['(g?megabuf)'\]\[Math\.floor\(a\['\1'\]\)\]=0;\s*(?:a\['(g?megabuf)'\]\[Math\.floor\(a\['\1'\]\)\]=0;\s*)?a\['\1'\]\+=1;\}/g;
const countedHeader =
  /^for\s*\(var\s+(mdparser_idx\d+)\s*=\s*0\s*;\s*\1\s*<\s*([^;{}]+);\s*\1\+\+\s*\)\s*\{/;
const conditionalStart = /^do\{(mdparser_count\d+)\+=1;(mdparser_idx\d+)=/;
const conditionalEnd =
  /^while\(Math\.abs\((mdparser_idx\d+)\)>0\.000010&&(mdparser_count\d+)<1048576\);/;

// In a statement-only if(test, loop(...), 0), converter 0.1.2 can emit
// "return for (...)". Its outer ternary discards the return value, so the
// consequent must run the loop for side effects. Keep value-bearing uses explicit.
function repairDiscardedLoopReturns(raw, part) {
  if (!/\breturn\s+for\s*\(/.test(raw)) return raw;
  const stack = [],
    partners = new Map(),
    returns = [];
  const tokens = /[(){}]|\breturn\s+(?=for\s*\()/g;
  for (const match of raw.matchAll(tokens)) {
    const token = match[0],
      at = match.index;
    if (token === '(' || token === '{') stack.push(at);
    else if (token === ')' || token === '}') {
      const start = stack.pop();
      partners.set(at, start);
      partners.set(start, at);
    } else {
      returns.push({ at, length: token.length, fn: stack.at(-1) });
    }
  }
  for (const { at, length, fn } of returns.reverse()) {
    const header = countedHeader.exec(raw.slice(at + length));
    const loopEnd = header && partners.get(at + length + header[0].length - 1);
    const fnHead = '?((function()';
    const question = fn - fnHead.length;
    const conditionStart = partners.get(question - 1);
    const outerStart = conditionStart - 1;
    if (
      !Number.isInteger(loopEnd) ||
      !raw.startsWith('})()):(0));', loopEnd + 1) ||
      raw.slice(question, fn) !== fnHead ||
      raw[conditionStart] !== '(' ||
      raw[outerStart] !== '(' ||
      !/(?:^|[;{])\s*$/.test(raw.slice(0, outerStart))
    ) {
      throw Error('Unsupported value-bearing counted-loop return in MilkDrop EEL ' + part + '.');
    }
    // Preserve offsets for any earlier return examined by this pass.
    raw = raw.slice(0, at) + ' '.repeat(length) + raw.slice(at + length);
  }
  return raw;
}

function instrument(raw, part, init) {
  if (!/\b(?:do\s*\{|(?:while|for)\s*\()/.test(raw)) return null;
  raw = repairDiscardedLoopReturns(raw, part);
  const label = JSON.stringify(part);
  if (init) {
    raw = raw.replace(clearLoop, (all, index, counter, size, first, second) => {
      const requested = Number(size),
        count = Math.min(requested, nativeLoopLimit),
        buffers = second ? [first, second] : [first];
      if (count < 8192 || requested > bulkCellLimit || buffers.includes(index))
        return all;
      return (
        "a['" +
        index +
        "']=0; a['" +
        index +
        "']=prismBudget.clear(a," +
        JSON.stringify(buffers) +
        ',' +
        count +
        ',' +
        label +
        ');'
      );
    });
  }
  const tokens = /\b(?:do(?=\s*\{)|(?:while|for)(?=\s*\())/g;
  const open = [];
  let mark = 0,
    output = '';
  for (let token; (token = tokens.exec(raw));) {
    const at = token.index,
      rest = raw.slice(at);
    output += raw.slice(mark, at);
    let m, replacement;
    if (token[0] === 'for') {
      m = countedHeader.exec(rest);
      if (!m) throw Error('Unrecognized counted-loop form in MilkDrop EEL ' + part + '.');
      const [, index, expr] = m,
        end = index + '_end';
      const size = Number(expr.trim()),
        cap = init ? initLoopLimit : singleFrameLoopLimit;
      if (Number.isFinite(size) && countIterations(size) > cap)
        throw Error(
          'MilkDrop EEL ' + part + ' loop requests ' + size + ' iterations (limit ' + cap + ').',
        );
      replacement =
        'for(var ' +
        index +
        '=0,' +
        end +
        '=prismBudget.count(' +
        expr +
        ',' +
        label +
        ');' +
        index +
        '<' +
        end +
        ';' +
        index +
        '++){prismBudget.step(' +
        label +
        ');';
    } else if (token[0] === 'do') {
      m = conditionalStart.exec(rest);
      if (!m) throw Error('Unrecognized condition-controlled loop in MilkDrop EEL ' + part + '.');
      open.push([m[1], m[2]]);
      replacement = 'do{prismBudget.step(' + label + ',' + m[1] + ');' + m[0].slice(3);
    } else {
      m = conditionalEnd.exec(rest);
      const pair = open.pop();
      if (!m || !pair || pair[0] !== m[2] || pair[1] !== m[1])
        throw Error('Unrecognized condition-controlled loop in MilkDrop EEL ' + part + '.');
      // Native x87 tests the C0 (less or unordered) bit after FCOMP.
      // Equality to g_closefact continues the loop; NaN stops it.
      replacement = m[0].replace('>0.000010', '>=0.000010');
    }
    output += replacement;
    mark = at + m[0].length;
    tokens.lastIndex = mark;
  }
  if (open.length)
    throw Error('Incomplete condition-controlled loop in MilkDrop EEL ' + part + '.');
  return (
    'var prismBudget=' +
    emittedBinding +
    ';prismBudget.enter();try{' +
    output +
    raw.slice(mark) +
    '}finally{prismBudget.leave(' +
    label +
    ');}'
  );
}
export function guardCompiledLoops(preset) {
  let limited = false;
  const entries = [
    ['preset', preset],
    ...(preset.waves || []).map((v, i) => ['wave ' + (i + 1), v]),
    ...(preset.shapes || []).map((v, i) => ['shape ' + (i + 1), v]),
  ];
  for (const [section, object] of entries) {
    for (const key of ['init_eqs_str', 'frame_eqs_str', 'pixel_eqs_str', 'point_eqs_str']) {
      const raw = object?.[key];
      if (typeof raw !== 'string') continue;
      const part = section + ' ' + key.split('_')[0];
      const result = instrument(raw, part, key === 'init_eqs_str');
      if (result !== null) {
        object[key] = result;
        limited = true;
      }
    }
  }
  return limited;
}
