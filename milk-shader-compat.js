// Classic worker helper. Convert only expressions whose scalar/vector widths
// we can establish. Unknown syntax stays available to the original converter.
(() => {
  const vector = (width) => 'float' + width;
  const commonWidths = {
    uv: 2,
    uv_orig: 2,
    ret: 3,
    rand_frame: 4,
    rand_preset: 4,
    roam_cos: 4,
    roam_sin: 4,
    slow_roam_cos: 4,
    slow_roam_sin: 4,
    texsize: 4,
    aspect: 4,
    time: 1,
    rad: 1,
    ang: 1,
    bass: 1,
    mid: 1,
    treb: 1,
  };
  const widthPreserving = new Set([
    'sin',
    'cos',
    'tan',
    'abs',
    'frac',
    'floor',
    'ceil',
    'sqrt',
    'rsqrt',
    'saturate',
    'normalize',
    'exp',
    'log',
    'round',
    'sign',
  ]);
  const scalarFunctions = new Set(['length', 'distance', 'lum', 'dot']);
  const textureFunctions = new Set(['tex2d', 'tex3d', 'tex2dlod']);
  function localWidths(shader) {
    const widths = new Map(Object.entries(commonWidths));
    const declarations = /\bfloat([234]?)\s+([A-Za-z_]\w*)(?!\w)/g;
    for (const m of shader.matchAll(declarations)) {
      let start = m.index + m[0].length;
      if (/^\s*\(/.test(shader.slice(start))) continue;
      const width = Number(m[1] || 1);
      function add(name) {
        widths.set(name, widths.has(name) && widths.get(name) !== width ? 0 : width);
      }
      add(m[2]);
      // A comma separated declaration without initializers shares its type.
      const rest = /^((?:\s*,\s*[A-Za-z_]\w*)+)\s*;/.exec(shader.slice(start));
      if (rest) for (const name of rest[1].slice(rest[1].indexOf(',') + 1).split(',')) add(name.trim());
    }
    return widths;
  }
  // Split declarators and aggregate components without splitting nested calls.
  function splitArgs(source) {
    let start = 0,
      depth = 0;
    const parts = [];
    for (let i = 0; i < source.length; i++) {
      if (source[i] === '(' || source[i] === '[') depth++;
      else if (source[i] === ')' || source[i] === ']') depth--;
      else if (source[i] === ',' && !depth) {
        parts.push(source.slice(start, i));
        start = i + 1;
      }
    }
    parts.push(source.slice(start));
    return parts;
  }
  self.prismMilkShaderArgs = splitArgs;
  const relational = {
    '<': 'lessThan',
    '>': 'greaterThan',
    '<=': 'lessThanEqual',
    '>=': 'greaterThanEqual',
    '==': 'equal',
    '!=': 'notEqual',
  };
  function functionBodies(shader) {
    const defs = [],
      header = /\b(float(?:[234])?|int|bool)\s+(\w+)\s*\(([^(){};]*)\)\s*\{/g;
    for (const m of shader.matchAll(header)) {
      const args = m[3].trim()
        ? m[3].split(',').map((x) => /^\s*(?:in\s+)?(float[234]?|int|bool)\s+(\w+)\s*$/.exec(x))
        : [];
      if (args.some((x) => !x)) continue;
      let end = m.index + m[0].length,
        depth = 1;
      const start = end;
      while (end < shader.length && depth) {
        if (shader[end] === '{') depth++;
        else if (shader[end] === '}') depth--;
        end++;
      }
      if (!depth)
        defs.push({
          name: m[2],
          type: m[1],
          args: args.map((x) => ({ type: x[1], name: x[2] })),
          start,
          end: end - 1,
        });
    }
    return defs;
  }
  function convertExpression(source, widths, target, helpers = new Map(), integers = new Set()) {
    const tokens =
      source.match(/[A-Za-z_]\w*|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|<=|>=|!=|==|[^\s]/g) || [];
    if (!tokens.length || tokens.length > 512) return source;
    let at = 0,
      changed = false;
    const node = (text, width, integer = false) => ({ text, width, integer });
    function narrow(v, width) {
      if (!width || !v.width || width === v.width) return v;
      if (width === 1 && v.width > 1) {
        changed = true;
        return node('(' + v.text + ').x', 1);
      }
      if (v.width > width || v.width === 1) {
        changed = true;
        return node(vector(width) + '(' + v.text + ')', width);
      }
      return v;
    }
    function atom() {
      const t = tokens[at++];
      let result;
      if (!t) throw 0;
      if (t === '!') {
        const a = atom();
        if (a.width !== 1) throw 0;
        changed = true;
        result = node('float(!bool(' + a.text + '))', 1);
      } else if (t === '-' || t === '+') {
        const arg = atom();
        result = node(t + arg.text, arg.width, arg.integer);
      } else if (t === '(') {
        const inside = parse(0);
        if (tokens[at++] !== ')') throw 0;
        result = node('(' + inside.text + ')', inside.width, inside.integer);
      } else if (/^(?:\d|\.\d)/.test(t)) result = node(t, 1);
      else if (/^[A-Za-z_]\w*$/.test(t)) {
        if (tokens[at] !== '(')
          result = node(
            t,
            widths.get(t) || (/^q(?:[1-9]|[12]\d|3[0-2])$/.test(t) ? 1 : 0),
            integers.has(t),
          );
        else {
          at++;
          const args = [];
          if (tokens[at] !== ')') {
            for (;;) {
              args.push(parse(0));
              if (tokens[at] !== ',') break;
              at++;
            }
          }
          if (tokens[at++] !== ')') throw 0;
          const type = /^float([234]?)$/.exec(t);
          const signature = helpers.get(t);
          if (signature && args.length === signature.args.length) {
            signature.args.forEach(({ type }, i) => {
              // GLSL overload resolution never applies HLSL's implicit casts.
              changed = true;
              const lanes = Number(type.slice(5)) || 1;
              args[i] = node(type + '(' + args[i].text + ')', lanes, type === 'int');
            });
          }
          if (textureFunctions.has(t.toLowerCase()) && args.length >= 2) {
            const lanes = t.toLowerCase() === 'tex3d' ? 3 : t.toLowerCase() === 'tex2dlod' ? 4 : 2;
            args[1] = narrow(args[1], lanes);
          }
          if (t === 'dot' && args.length === 2 && args.every((a) => a.width)) {
            const lanes = Math.min(...args.map((a) => a.width).filter((x) => x > 1));
            if (Number.isFinite(lanes)) for (let i = 0; i < 2; i++) args[i] = narrow(args[i], lanes);
          }
          if (t === 'min' && args.length === 2 && args[0].width === 1 && args[1].width > 1)
            args[0] = narrow(args[0], args[1].width);
          // These HLSL intrinsics are component-wise. A narrower vector
          // argument sets their lane count; scalar broadcast is already handled
          // by the worker overloads.
          let componentWidth = 0;
          if (['lerp', 'min', 'max', 'pow', 'atan2'].includes(t) && args.every((a) => a.width)) {
            const lanes = args.map((a) => a.width).filter((n) => n > 1);
            componentWidth = lanes.length ? Math.min(...lanes) : 1;
            for (let i = 0; i < args.length; i++)
              if (args[i].width > componentWidth) args[i] = narrow(args[i], componentWidth);
          }
          const w =
            (signature ? Number(signature.type.slice(5)) || 1 : 0) ||
            componentWidth ||
            (type
              ? Number(type[1] || 1)
              : textureFunctions.has(t.toLowerCase())
                ? 4
                : /^Get(?:Pixel|Blur[123])$/.test(t)
                  ? 3
                  : scalarFunctions.has(t)
                    ? 1
                    : widthPreserving.has(t)
                      ? args[0]?.width || 0
                      : 0);
          result = node(t + '(' + args.map((a) => a.text).join(',') + ')', w);
        }
      } else throw 0;
      while (tokens[at] === '.') {
        at++;
        const sw = tokens[at++];
        if (!/^[xyzwrgba]{1,4}$/.test(sw)) throw 0;
        result = node(result.text + '.' + sw, sw.length);
      }
      return result;
    }
    const priority = {
      '<': 1,
      '>': 1,
      '<=': 1,
      '>=': 1,
      '==': 1,
      '!=': 1,
      '+': 2,
      '-': 2,
      '*': 3,
      '/': 3,
    };
    function parse(min) {
      let a = atom();
      while (Object.hasOwn(priority, tokens[at]) && priority[tokens[at]] >= min) {
        const op = tokens[at++];
        let b = parse(priority[op] + 1);
        // An integral literal paired with an int parameter stays integral.
        // The downstream float-literal pass requires the explicit cast here.
        if (a.integer && /^[+-]?\d+$/.test(b.text)) {
          b = node('int(' + b.text + ')', 1, true);
          changed = true;
        }
        if (b.integer && /^[+-]?\d+$/.test(a.text)) {
          a = node('int(' + a.text + ')', 1, true);
          changed = true;
        }
        // The ordinary scalar/vector expressions here are floating-point when
        // one arithmetic operand is a genuinely floating reference.
        if (a.integer && b.width && !b.integer) {
          a = node('float(' + a.text + ')', 1);
          changed = true;
        }
        if (b.integer && a.width && !a.integer) {
          b = node('float(' + b.text + ')', 1);
          changed = true;
        }
        // HLSL implicitly truncates the larger vector. Both languages broadcast
        // a scalar in ordinary arithmetic, so that case needs no operand cast.
        if (a.width > 1 && b.width > 1 && a.width !== b.width) {
          const common = Math.min(a.width, b.width);
          a = narrow(a, common);
          b = narrow(b, common);
        }
        const w = a.width && b.width ? Math.max(a.width, b.width) : 0;
        if (Object.hasOwn(relational, op) && w) {
          changed = true;
          if (w === 1) a = node('float(' + a.text + op + b.text + ')', 1);
          else {
            a = narrow(a, w);
            b = narrow(b, w);
            a = node(vector(w) + '(' + relational[op] + '(' + a.text + ',' + b.text + '))', w);
          }
        } else a = node('(' + a.text + op + b.text + ')', w, a.integer && b.integer);
      }
      return a;
    }
    try {
      let v = parse(0);
      if (at !== tokens.length) return source;
      v = narrow(v, target);
      return changed ? v.text : source;
    } catch {
      return source;
    }
  }
  function lowerShaderWidths(shader) {
    shader = shader.replace(/\bfloat1\b/g, 'float');
    // MilkDrop's include.fx uses M_PI_2 for a full turn.
    const constants = {
      M_PI: '3.14159265359',
      M_PI_2: '6.28318530718',
      M_INV_PI_2: '0.159154943091895',
    };
    for (const [name, value] of Object.entries(constants)) {
      if (!new RegExp('^\\s*#\\s*define\\s+' + name + '\\b', 'm').test(shader))
        shader = shader.replace(new RegExp('\\b' + name + '\\b', 'g'), value);
    }
    // Scalar brace initializers supply a matrix in HLSL row order. The
    // existing stageMul implementation stores its transpose in GLSL.
    shader = shader.replace(
      /\b(float([234])x([234]))(\s+\w+\s*=\s*)\{([^{};]+)\}\s*;/g,
      (full, type, rows, columns, decl, values) =>
        splitArgs(values).length === Number(rows) * Number(columns)
          ? type + decl + type + '(' + values + ');'
          : full,
    );
    const definitions = functionBodies(shader),
      helpers = new Map();
    for (const f of definitions) helpers.set(f.name, helpers.has(f.name) ? null : f);
    const widths = localWidths(shader);
    // Returns inside typed helpers use the same numeric/width rules as the
    // shader body. Compound blocks and integer loop headers remain intact.
    for (const f of definitions.toReversed()) {
      const local = new Map(widths),
        ints = new Set();
      for (const a of f.args) {
        local.set(a.name, Number(a.type.slice(5)) || 1);
        if (a.type === 'int') ints.add(a.name);
      }
      let body = shader.slice(f.start, f.end);
      const target = Number(f.type.slice(5)) || 1;
      body = body.replace(/\breturn\s+([^;{}]+);/g, (full, src) => {
        const v = convertExpression(src, local, target, helpers, ints);
        if (v === src) return full;
        return 'return ' + f.type + '(' + v + ');';
      });
      body = lowerAssign(body, local, helpers, ints);
      shader = shader.slice(0, f.start) + body + shader.slice(f.end);
    }
    const start = /\bshader_body\s*\{/.exec(shader);
    if (!start) return shader;
    const begin = start.index + start[0].length;
    return shader.slice(0, begin) + lowerAssign(shader.slice(begin), widths, helpers);
  }
  function lowerAssign(shader, widths, helpers, ints = new Set()) {
    return shader.replace(
      /(^|[;{}\n])([ \t]*(?:(float[234]?)\s+)?([A-Za-z_]\w*)(?:\.([xyzwrgba]{1,4}))?\s*([+*/-]?=)(?!=)\s*)([^;{}]+)(?=;)/g,
      (full, delimiter, prefix, type, name, swizzle, operator, rhs) => {
        const width = swizzle?.length || (type ? Number(type.slice(5) || 1) : widths.get(name));
        if (!width) return full;
        return delimiter + prefix + convertExpression(rhs, widths, width, helpers, ints);
      },
    );
  }
  self.prismMilkShaderInitializer = (rhs, type, shader) => {
    return /^float[234]?$/.test(type)
      ? convertExpression(rhs, localWidths(shader), Number(type.slice(5)) || 1)
      : rhs;
  };
  self.prismMilkShaderWidths = lowerShaderWidths;
})();
