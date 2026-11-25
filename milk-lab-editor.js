import { namedTextureRefs, embedShaderTexture } from './milk-textures.js';
import {
  embedSprite,
  parseSprite,
  spriteField,
  starterSprite,
  spriteBlendNames,
} from './milk-sprite.js';
import { nativePatterns, reversiblePatterns } from './milk-blend-patterns.js';
import {
  defaults,
  validate,
  starter,
  starterNames,
  MODE_NAMES,
  patternForMode,
  modeForPattern,
  nativeBlendSettings,
  BEAT_NAMES,
  param,
  putParam,
  readColor,
  putColor,
  codeBlock,
  putCode,
  splitDouble,
  encodeDouble,
} from './milk-lab-format.js';

function node(tag, text, cls) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}
function select(values, value, change) {
  const input = node('select');
  for (const [key, name] of Object.entries(values)) input.add(new Option(name, key));
  input.value = String(value);
  input.onchange = () => change(input.value);
  return input;
}
function field(parent, label, input) {
  const wrap = node('label');
  wrap.append(node('span', label), input);
  parent.append(wrap);
  return input;
}
function button(parent, label, click) {
  const b = node('button', label);
  b.type = 'button';
  b.onclick = click;
  parent.append(b);
  return b;
}
function range(parent, label, val, min, max, step, change) {
  const wrapper = node('label', undefined, 'milk-range'),
    caption = node('span', label);
  const meter = node('output', String(Number(Number(val).toFixed(3))));
  const input = node('input');
  input.type = 'range';
  input.min = min;
  input.max = max;
  input.step = step;
  input.value = val;
  input.setAttribute('aria-label', label);
  input.oninput = () => {
    meter.textContent = input.value;
    change(input.valueAsNumber);
  };
  caption.append(meter);
  wrapper.append(caption, input);
  parent.append(wrapper);
}
function check(parent, label, value, change) {
  const input = node('input');
  input.type = 'checkbox';
  input.checked = value;
  input.onchange = () => change(input.checked);
  const wrap = node('label', undefined, 'milk-check');
  wrap.append(input, node('span', label));
  parent.append(wrap);
}
function download(content, name) {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/plain' })),
    a = node('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function details(parent, label, opened = false) {
  const group = node('details');
  group.open = opened;
  const summary = node('summary', label),
    body = node('div', undefined, 'milk-fields');
  group.append(summary, body);
  parent.append(group);
  return body;
}
const rgb = (prefix) => ['r', 'g', 'b'].map((c) => prefix + c);
const modeList = Object.fromEntries(
  [
    'Circle',
    'XY scope',
    'Centered scope',
    'Derivative line',
    'Momentum',
    'Explosive',
    'Line',
    'Stereo line',
  ].map((v, i) => [i, i + ' · ' + v]),
);
const slots = Object.fromEntries([0, 1, 2, 3].map((i) => [i, 'Slot ' + (i + 1)]));
const versionedChecked = (source, key, fallback = 0) => Number(param(source, key) ?? fallback) !== 0;

export function mountMilkEditor(host, initial, onEdit, context = {}) {
  let conf = validate(initial ?? defaults()),
    index = 0,
    waveSlot = 0,
    shapeSlot = 0,
    dead = false,
    importTicket = 0,
    spriteTicket = 0;
  const outer = node('div', undefined, 'milk-lab');
  const mixer = node('section'),
    bank = node('section'),
    status = node('p', undefined, 'milk-status');
  status.setAttribute('role', 'status');
  const spritePanel = node('section');
  const texturePanel = node('section'),
    textureJobs = new Map();
  let textureSignature;
  outer.append(mixer, spritePanel, texturePanel, bank, status);
  host.replaceChildren(outer);
  if (!document.querySelector('link[href$="milk-lab.css"]')) {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = new URL('milk-lab.css', import.meta.url).href;
    document.head.append(css);
  }
  const notify = () => {
    refreshTextures();
    onEdit?.(structuredClone(conf));
  };
  const write = (key, value) => {
    conf[key] = value;
    notify();
  };
  const deck = () => conf.decks[index];
  const source = () => deck().source;
  function updateSource(text) {
    deck().source = text;
    notify();
  }
  const attr = (key, value) => updateSource(putParam(source(), key, value));
  function slider(group, label, key, min, max, step, fallback) {
    range(group, label, Number(param(source(), key) ?? fallback), min, max, step, (value) =>
      attr(key, value),
    );
  }
  function color(group, label, keys, fallback) {
    const input = node('input');
    input.type = 'color';
    input.value = readColor(source(), keys, fallback);
    input.oninput = () => updateSource(putColor(source(), keys, input.value));
    field(group, label, input);
  }
  function toggle(group, label, key, fallback = 0) {
    check(group, label, versionedChecked(source(), key, fallback), (v) => attr(key, v ? 1 : 0));
  }
  function code(group, label, prefix, placeholder) {
    const input = node('textarea');
    input.spellcheck = false;
    input.rows = 4;
    input.placeholder = placeholder ?? '';
    input.value = codeBlock(source(), prefix);
    input.oninput = () => updateSource(putCode(source(), prefix, input.value));
    const fieldEl = field(group, label, input);
    fieldEl.parentElement.classList.add('milk-wide');
  }
  let meters;
  function buildMix() {
    mixer.replaceChildren();
    mixer.append(node('h3', 'Two-deck mix'));
    const m = node('div', undefined, 'milk-fields');
    mixer.append(m);
    const modes = node('select');
    for (const [title, options] of [
      ['Studio', MODE_NAMES],
      ['MilkDrop 3', nativePatterns],
    ]) {
      const group = node('optgroup');
      group.label = title;
      for (const [key, name] of Object.entries(options))
        group.append(new Option(name, title === 'Studio' ? key : 'milk3/' + key));
      modes.append(group);
    }
    const native = conf.milk3 && Object.hasOwn(nativePatterns, patternForMode(conf.mode));
    modes.value = native ? 'milk3/' + patternForMode(conf.mode) : conf.mode;
    modes.onchange = () => {
      if (modes.value.startsWith('milk3/')) {
        conf.mode = modeForPattern(modes.value.slice(6));
        conf.milk3 ??= nativeBlendSettings();
        conf.milk3.direction = conf.reverse
          ? -1
          : conf.milk3.direction === -1
            ? 1
            : conf.milk3.direction;
      } else {
        conf.mode = modes.value;
        delete conf.milk3;
      }
      notify();
      buildMix();
    };
    field(m, 'Blend mode', modes);
    range(m, 'Crossfader · A to B', conf.mix, 0, 1, 0.01, (v) => write('mix', v));
    if (native) {
      const pat = patternForMode(conf.mode);
      if (reversiblePatterns.includes(pat))
        check(m, 'Reveal from inside', conf.reverse, (value) => {
          conf.milk3.direction = value ? -1 : 1;
          write('reverse', value);
        });
      const random = details(mixer, 'MilkDrop pattern values');
      const inputs = [];
      for (let i = 0; i < 5; i++) {
        const input = node('input');
        input.type = 'number';
        input.min = 0;
        input.max = 1;
        input.step = 'any';
        input.value = String(conf.milk3.randoms[i]);
        input.onchange = () => {
          if (!Number.isFinite(input.valueAsNumber) || !input.validity.valid) {
            input.value = String(conf.milk3.randoms[i]);
            status.textContent = 'Pattern values must be between zero and one.';
            return;
          }
          conf.milk3.randoms[i] = input.valueAsNumber;
          notify();
        };
        inputs.push(field(random, 'Random ' + (i + 1), input));
      }
      button(random, 'Reroll pattern values', () => {
        const values = crypto.getRandomValues(new Uint16Array(5));
        conf.milk3.randoms = Array.from(values, (v) => ((v >>> 1) % 7381) / 7380);
        inputs.forEach((input, i) => {
          input.value = String(conf.milk3.randoms[i]);
        });
        notify();
      });
    } else {
      range(m, 'Mask feather', conf.softness, 0, 1, 0.01, (v) => write('softness', v));
      range(m, 'Mask angle', conf.angle, -180, 180, 1, (v) => write('angle', v));
      check(m, 'Reverse mask', conf.reverse, (v) => write('reverse', v));
    }
    const rhythm = details(mixer, 'Beat controls');
    field(
      rhythm,
      'Beat action',
      select(BEAT_NAMES, conf.beat, (v) => write('beat', v)),
    );
    range(rhythm, 'Onset sensitivity', conf.sensitivity, 0, 1, 0.01, (v) => write('sensitivity', v));
    range(rhythm, 'Modulation depth', conf.beatDepth, 0, 1, 0.01, (v) => write('beatDepth', v));
    range(rhythm, 'Beats per switch', conf.switchEvery, 1, 32, 1, (v) => write('switchEvery', v));
    meters = node('div', undefined, 'milk-meters');
    const meterNames = ['Bass', 'Mid', 'Treble', 'Beat', 'A / B'];
    for (const name of meterNames) {
      const el = node('meter');
      el.min = 0;
      el.max = 1;
      el.value = 0;
      el.setAttribute('aria-label', name);
      field(meters, name, el);
    }
    rhythm.append(meters);
  }
  function buildSprite() {
    spritePanel.replaceChildren();
    const group = details(spritePanel, 'Preset sprite', Boolean(conf.spriteSource));
    let raw,
      rawDirty = false;
    const change = (key, v) => {
      conf.spriteSource = spriteField(conf.spriteSource, key, v);
      if (raw && !rawDirty) raw.value = conf.spriteSource;
      notify();
    };
    if (!conf.spriteSource) {
      button(group, 'Add sprite', () => {
        conf.spriteSource = starterSprite();
        buildSprite();
        notify();
      });
      return;
    }
    const parsed = parseSprite(conf.spriteSource),
      c = parsed.config;
    const reference = node('input');
    reference.value = c.SpriteName;
    reference.maxLength = 240;
    reference.onchange = () => {
      change('SpriteName', reference.value.replace(/[\r\n]/g, '').trim());
      buildSprite();
    };
    field(group, 'Sprite image reference', reference);
    const info = node(
      'p',
      conf.spriteImage
        ? 'Embedded ' +
            conf.spriteImage.name +
            ' · ' +
            conf.spriteImage.width +
            ' × ' +
            conf.spriteImage.height
        : 'Image unresolved · ' +
            (c.SpriteName || 'no image reference') +
            '. Choose the corresponding local image.',
      'milk-wide',
    );
    info.setAttribute('role', 'status');
    group.append(info);
    const upload = node('input');
    upload.type = 'file';
    upload.accept = 'image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif';
    field(group, 'Relink sprite image', upload);
    upload.onchange = async () => {
      const at = ++spriteTicket,
        file = upload.files?.[0];
      if (!file) return;
      try {
        const image = await embedSprite(file);
        if (dead || at !== spriteTicket || !conf.spriteSource) return;
        conf.spriteImage = image;
        if (!c.SpriteName || c.SpriteName === 'sprites\\prism-sprite.png')
          conf.spriteSource = spriteField(
            conf.spriteSource,
            'SpriteName',
            'sprites\\' + image.name.replace(/[\\/\r\n]/g, '_'),
          );
        notify();
        buildSprite();
        status.textContent = 'Sprite image embedded in the artwork.';
      } catch (e) {
        if (!dead && at === spriteTicket) info.textContent = 'Image could not be linked. ' + e.message;
      } finally {
        upload.value = '';
      }
    };
    // These offsets are added to authored EEL values before the target aspect correction.
    for (const [key, label] of [
      ['SpriteX', 'Horizontal offset'],
      ['SpriteY', 'Vertical offset'],
      ['SpriteSX', 'Width offset'],
      ['SpriteSY', 'Height offset'],
      ['SpriteAlpha', 'Sprite opacity'],
      ['SpriteSpeed', 'Rotation speed'],
    ]) {
      const input = node('input');
      input.type = 'number';
      input.step = 'any';
      input.value = c[key];
      input.onchange = () => {
        if (!Number.isFinite(input.valueAsNumber)) {
          input.value = c[key];
          return;
        }
        change(key, input.valueAsNumber);
      };
      field(group, label, input);
    }
    field(
      group,
      'Sprite rotation',
      select({ 0: 'None', 1: 'Clockwise', 2: 'Counterclockwise' }, c.SpriteRot, (v) =>
        change('SpriteRot', v),
      ),
    );
    field(
      group,
      'Sprite layer',
      select(
        {
          0: 'Final overlay',
          1: 'After warp',
          2: 'After shapes',
          3: 'After custom waves',
          4: 'After borders',
        },
        c.SpriteLayer,
        (v) => change('SpriteLayer', v),
      ),
    );
    field(
      group,
      'Sprite blend',
      select(Object.fromEntries(spriteBlendNames.map((name, i) => [i, name])), c.SpriteBlend, (v) =>
        change('SpriteBlend', v),
      ),
    );
    check(group, 'Burn into deck B feedback', c.SpriteBurn !== 0, (v) =>
      change('SpriteBurn', v ? 1 : 0),
    );
    const key = node('input');
    key.type = 'color';
    key.value = '#' + c.SpriteColorKey.slice(2);
    key.onchange = () => change('SpriteColorKey', '0x' + key.value.slice(1));
    field(group, 'Transparent color key', key);
    const code = details(spritePanel, 'Sprite source and expressions');
    raw = node('textarea');
    raw.rows = 11;
    raw.spellcheck = false;
    raw.value = conf.spriteSource;
    raw.oninput = () => {
      rawDirty = true;
    };
    field(code, 'Raw sprite block', raw).parentElement.classList.add('milk-wide');
    button(code, 'Apply sprite source', () => {
      try {
        const next = validate({ ...conf, spriteSource: raw.value.trim().replace(/\r/g, '') });
        if (
          parseSprite(next.spriteSource).config.SpriteName !==
          parseSprite(conf.spriteSource).config.SpriteName
        )
          delete next.spriteImage;
        spriteTicket++;
        conf = next;
        buildSprite();
        notify();
      } catch (e) {
        status.textContent = e.message;
      }
    });
    const diagnostics = node(
      'p',
      parsed.diagnostics.join(' ') ||
        (parsed.statements
          ? 'Parsed ' + parsed.statements + ' sprite expression lines.'
          : 'Using static sprite placement.'),
      'milk-wide',
    );
    diagnostics.setAttribute('role', 'status');
    code.append(diagnostics);
    button(group, 'Remove sprite', () => {
      spriteTicket++;
      delete conf.spriteSource;
      delete conf.spriteImage;
      buildSprite();
      notify();
    });
  }
  function refreshTextures(force = false) {
    const slots = conf.shaderTextures || [],
      items = new Map();
    for (const [i, deck] of conf.decks.entries()) {
      for (const ref of namedTextureRefs(deck.source)) {
        const key = ref.name.toLowerCase();
        if (!items.has(key)) items.set(key, { name: ref.name, uses: [] });
        items.get(key).uses.push('deck ' + (i ? 'B' : 'A') + ' ' + ref.passes.join(' and '));
      }
    }
    for (const slot of slots)
      if (!items.has(slot.name.toLowerCase()))
        items.set(slot.name.toLowerCase(), { name: slot.name, uses: [] });
    const identity = JSON.stringify(
      [...items].map(([key, v]) => [
        key,
        v.uses,
        slots.find((s) => s.name.toLowerCase() === key)?.image.name,
      ]),
    );
    if (!force && identity === textureSignature) return;
    textureSignature = identity;
    texturePanel.replaceChildren();
    if (!items.size) return;
    const panel = details(texturePanel, 'Named shader textures', true);
    for (const [key, ref] of items) {
      const attached = slots.find((s) => s.name.toLowerCase() === key);
      const line = node(
        'p',
        ref.name +
          ' · ' +
          (ref.uses.join(', ') || 'unused attachment') +
          ' · ' +
          (attached
            ? attached.image.name + ' (' + attached.image.width + ' × ' + attached.image.height + ')'
            : 'image required'),
      );
      panel.append(line);
      const input = node('input');
      input.type = 'file';
      input.accept = 'image/png,image/jpeg,image/webp,image/gif,image/avif,image/bmp';
      field(panel, 'Link shader texture ' + ref.name, input);
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) return;
        const job = Symbol(key);
        textureJobs.set(key, job);
        const previous = conf;
        try {
          const image = await embedShaderTexture(file);
          if (dead || previous !== conf || textureJobs.get(key) !== job) return;
          const retained = (conf.shaderTextures || []).filter((s) => s.name.toLowerCase() !== key);
          const next = validate({ ...conf, shaderTextures: [...retained, { name: ref.name, image }] });
          conf.shaderTextures = next.shaderTextures;
          refreshTextures(true);
          notify();
          status.textContent = 'Linked ' + file.name + ' to ' + ref.name + '.';
        } catch (error) {
          if (!dead && textureJobs.get(key) === job) status.textContent = error.message;
        } finally {
          input.value = '';
        }
      };
      if (attached)
        button(panel, 'Remove texture ' + ref.name, () => {
          textureJobs.delete(key);
          conf.shaderTextures = (conf.shaderTextures || []).filter((s) => s.name.toLowerCase() !== key);
          if (!conf.shaderTextures.length) delete conf.shaderTextures;
          refreshTextures(true);
          notify();
        });
    }
  }
  function buildDeck() {
    const openGroups = new Set(
      [...bank.querySelectorAll('details[open] > summary')].map((el) => el.textContent),
    );
    bank.replaceChildren();
    const bar = node('div', undefined, 'milk-decks');
    for (let i = 0; i < 2; i++) {
      const b = button(bar, (i ? 'B' : 'A') + ' · ' + conf.decks[i].name, () => {
        index = i;
        buildDeck();
      });
      b.setAttribute('aria-pressed', String(i === index));
    }
    bank.append(bar);
    const setup = node('div', undefined, 'milk-fields');
    bank.append(setup);
    const name = node('input');
    name.value = deck().name;
    name.maxLength = 100;
    name.onchange = () => {
      deck().name = name.value.trim().slice(0, 100) || 'Untitled';
      notify();
      buildDeck();
    };
    field(setup, 'Deck name', name);
    const starters = select(Object.fromEntries(starterNames.map((v, i) => [i, v])), index, () => {});
    field(setup, 'Starter', starters);
    const actions = node('div', undefined, 'milk-actions milk-wide');
    setup.append(actions);
    button(actions, 'Load starter', () => {
      conf.decks[index] = starter(Number(starters.value));
      notify();
      buildDeck();
      status.textContent = 'Loaded ' + deck().name + ' into deck ' + (index ? 'B.' : 'A.');
    });
    const file = node('input');
    file.type = 'file';
    file.accept = '.milk,.milk2';
    file.hidden = true;
    button(actions, 'Import .milk / .milk2', () => file.click());
    actions.append(file);
    button(actions, 'Download pair .milk2', () => {
      try {
        download(encodeDouble(conf), 'Prism pair.milk2');
        status.textContent = conf.spriteSource
          ? 'Pair exported with its sprite reference. Supply its image beside the MilkDrop installation under the referenced path.'
          : 'Exported both decks and the spatial blend.';
        if (conf.shaderTextures?.length)
          status.textContent +=
            ' Supply named shader images in the receiving MilkDrop texture directory.';
      } catch (e) {
        status.textContent = e.message;
      }
    });

    button(actions, 'Download deck .milk', () =>
      download(
        source(),
        (deck()
          .name.replace(/[^\w. -]/g, '')
          .trim() || 'deck') + '.milk',
      ),
    );
    file.onchange = async () => {
      const chosen = file.files?.[0],
        at = index,
        ticket = ++importTicket;
      if (!chosen) return;
      try {
        if (chosen.size > 2 * 1024 * 1024 + 32000) throw new Error('Choose a smaller MilkDrop file.');
        const text = await chosen.text();
        if (dead || ticket !== importTicket) return;
        if (/\.milk2$/i.test(chosen.name)) {
          const pair = splitDouble(text);
          spriteTicket++;
          conf = pair.settings;
          buildSprite();
          status.textContent = pair.message;
          buildMix();
        } else {
          const next = structuredClone(conf);
          next.decks[at] = {
            name: chosen.name.replace(/\.milk$/i, '').slice(0, 100),
            source: text,
          };
          conf = validate(next);
          status.textContent = 'Imported ' + chosen.name + ' into deck ' + (at ? 'B.' : 'A.');
        }
        buildDeck();
        notify();
      } catch (error) {
        status.textContent = error.message;
      } finally {
        file.value = '';
      }
    };
    const group = (label, opened = false) => details(bank, label, openGroups.has(label) || opened);
    const basic = group('Feedback and basic wave', true);
    slider(basic, 'Trail persistence', 'fDecay', 0.5, 1, 0.001, 0.98);
    slider(basic, 'Feedback zoom', 'zoom', 0.9, 1.1, 0.001, 1);
    slider(basic, 'Rotation', 'rot', -0.12, 0.12, 0.001, 0);
    slider(basic, 'Warp strength', 'warp', 0, 3, 0.01, 1);
    slider(basic, 'Echo zoom', 'fVideoEchoZoom', 0.5, 2, 0.01, 1);
    slider(basic, 'Echo opacity', 'fVideoEchoAlpha', 0, 1, 0.01, 0);
    field(
      basic,
      'Wave mode',
      select(modeList, Number(param(source(), 'nWaveMode') ?? 0), (v) => attr('nWaveMode', v)),
    );
    color(basic, 'Wave color', rgb('wave_'), '#50edd8');
    slider(basic, 'Wave opacity', 'fWaveAlpha', 0, 2, 0.01, 1);
    slider(basic, 'Wave scale', 'fWaveScale', 0.1, 5, 0.01, 1);
    slider(basic, 'Wave center X', 'wave_x', 0, 1, 0.01, 0.5);
    slider(basic, 'Wave center Y', 'wave_y', 0, 1, 0.01, 0.5);
    toggle(basic, 'Additive basic wave', 'bAdditiveWaves', 1);
    toggle(basic, 'Thick basic wave', 'bWaveThick');
    const shape = group('Custom shapes'),
      sp = 'shapecode_' + shapeSlot + '_';
    field(
      shape,
      'Shape slot',
      select(slots, shapeSlot, (v) => {
        shapeSlot = Number(v);
        buildDeck();
      }),
    );
    toggle(shape, 'Enable shape', sp + 'enabled');
    slider(shape, 'Sides', sp + 'sides', 3, 100, 1, 4);
    slider(shape, 'Instances', sp + 'num_inst', 1, 32, 1, 1);
    for (const [key, name, defaultVal] of [
      ['x', 'Shape X', 0.5],
      ['y', 'Shape Y', 0.5],
      ['rad', 'Radius', 0.1],
      ['a', 'Center opacity', 1],
      ['a2', 'Outer opacity', 0],
      ['border_a', 'Border opacity', 0.8],
    ])
      slider(shape, name, sp + key, 0, 1, 0.005, defaultVal);
    color(shape, 'Center color', rgb(sp), '#ffffff');
    color(
      shape,
      'Outer color',
      ['r2', 'g2', 'b2'].map((c) => sp + c),
      '#658ac1',
    );
    color(shape, 'Border color', rgb(sp + 'border_'), '#ffffff');
    toggle(shape, 'Additive shape', sp + 'additive');
    code(shape, 'Shape init EEL', 'shape_' + shapeSlot + '_init');
    code(shape, 'Shape frame EEL', 'shape_' + shapeSlot + '_per_frame');
    const wave = group('Custom waves'),
      wp = 'wavecode_' + waveSlot + '_';
    field(
      wave,
      'Wave slot',
      select(slots, waveSlot, (v) => {
        waveSlot = Number(v);
        buildDeck();
      }),
    );
    toggle(wave, 'Enable custom wave', wp + 'enabled');
    toggle(wave, 'Use FFT spectrum', wp + 'bSpectrum');
    toggle(wave, 'Render as dots', wp + 'bUseDots');
    toggle(wave, 'Thick custom wave', wp + 'bDrawThick');
    toggle(wave, 'Additive custom wave', wp + 'bAdditive');
    slider(wave, 'Samples', wp + 'samples', 16, 512, 1, 256);
    slider(wave, 'Gain', wp + 'scaling', 0.1, 8, 0.01, 1);
    slider(wave, 'Smoothing', wp + 'smoothing', 0, 1, 0.01, 0.5);
    slider(wave, 'Wave opacity', wp + 'a', 0, 1, 0.01, 1);
    color(wave, 'Custom wave color', rgb(wp), '#ffffff');
    code(wave, 'Wave init EEL', 'wave_' + waveSlot + '_init');
    code(wave, 'Wave frame EEL', 'wave_' + waveSlot + '_per_frame');
    code(wave, 'Wave point EEL', 'wave_' + waveSlot + '_per_point', 'x=sample; y=0.5+value1*0.15;');
    const equations = group('Preset equations and shaders');
    code(equations, 'Init EEL', 'per_frame_init_');
    code(equations, 'Per-frame EEL', 'per_frame_', 'rot=rot+0.01*bass;');
    code(equations, 'Per-pixel EEL', 'per_pixel_', 'zoom=zoom+0.02*sin(rad*8+time);');
    code(equations, 'Warp shader', 'warp_', 'shader_body { ret = tex2D(sampler_main, uv).xyz; }');
    code(
      equations,
      'Composition shader',
      'comp_',
      'shader_body { ret = tex2D(sampler_main, uv).xyz; }',
    );
    const raw = group('Complete deck source'),
      input = node('textarea');
    input.rows = 12;
    input.spellcheck = false;
    input.value = source();
    const wrap = field(raw, 'Classic .milk source', input).parentElement;
    wrap.classList.add('milk-wide');
    button(raw, 'Apply source', () => {
      try {
        const next = structuredClone(conf);
        next.decks[index].source = input.value;
        conf = validate(next);
        notify();
        buildDeck();
        status.textContent = 'Deck source applied.';
      } catch (error) {
        status.textContent = error.message;
      }
    });
    // The raw editor reflects all structured controls until the operator starts a source edit.
    let rawDirty = false;
    input.oninput = () => {
      rawDirty = true;
    };
    raw.parentElement.addEventListener('toggle', () => {
      if (!rawDirty) input.value = source();
    });
    bank.oninput = (e) => {
      if (e.target !== input && !rawDirty) input.value = source();
    };
  }
  function receive(event) {
    const data = event.detail;
    if (!data || !meters) return;
    const values = [data.bass, data.mid, data.treble, data.pulse, data.mix];
    meters.querySelectorAll('meter').forEach((m, i) => {
      m.value = Number(values[i]) || 0;
    });
  }
  context?.previewCanvas?.addEventListener('prism-milk-meter', receive);
  buildMix();
  buildSprite();
  refreshTextures();
  buildDeck();
  return () => {
    dead = true;
    context?.previewCanvas?.removeEventListener('prism-milk-meter', receive);
    bank.oninput = null;
    outer.remove();
  };
}
