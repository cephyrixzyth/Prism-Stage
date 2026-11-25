import test from 'node:test';
import assert from 'node:assert/strict';
import { createMidiConnection, createMidiRouter, decodeMidi, readMidiSettings } from '../midi.js';

test('decode accepts channel voice controls and notes and ignores unrelated messages', () => {
  assert.deepEqual(decodeMidi(Uint8Array.of(0xbf, 1, 64)), {
    kind: 'cc',
    channel: 16,
    address: 1,
    value: 64,
    pressed: true,
  });
  assert.deepEqual(decodeMidi([0x93, 60, 0]), {
    kind: 'note',
    channel: 4,
    address: 60,
    value: 0,
    pressed: false,
  });
  assert.equal(decodeMidi([0x82, 60, 120]).pressed, false);
  for (const bytes of [
    [0xf8],
    [0xf0, 1, 2],
    [0xc0, 4],
    [0xa0, 60, 1],
    [0xb0, 127, 0],
    [0xb0, 4, 128],
    [0xb0, -1, 44],
    null,
  ]) {
    assert.equal(decodeMidi(bytes), null);
  }
});

test('macros take absolute 7-bit CC values from the learned channel only', () => {
  const values = [],
    changes = [];
  const r = createMidiRouter({ setControl: (...pair) => values.push(pair) }, (...change) =>
    changes.push(change),
  );
  r.learn('scale');
  r.receive([0x90, 74, 100]);
  assert.equal(r.learning, 'scale');
  r.receive([0xb4, 74, 17]);
  assert.equal(r.learning, null);
  assert.deepEqual(values, []);
  assert.deepEqual(changes[0][0].scale, { kind: 'cc', channel: 5, address: 74 });
  for (const val of [0, 1, 64, 127]) r.receive([0xb4, 74, val]);
  r.receive([0xb3, 74, 1]);
  r.receive([0xb4, 75, 1]);
  assert.deepEqual(
    values,
    [[0], [1], [64], [127]].map(([v]) => ['scale', v / 127]),
  );
});

test('notes, note-off, zero velocity and repeated held events fire once per press', () => {
  let hits = 0;
  const r = createMidiRouter({
    toggleBlackout() {
      hits++;
    },
  });
  r.learn('toggleBlackout');
  r.receive([0x91, 36, 99]);
  r.receive([0x91, 36, 112]);
  assert.equal(hits, 0);
  r.receive([0x81, 36, 1]);
  r.receive([0x91, 36, 1]);
  r.receive([0x91, 36, 1]);
  assert.equal(hits, 1);
  r.receive([0x91, 36, 0]);
  r.receive([0x91, 36, 110]);
  assert.equal(hits, 2);
  r.receive([0x92, 36, 0]);
  r.receive([0x91, 36, 100]);
  assert.equal(hits, 2);
  r.receive([0xb1, 123, 0]);
  r.receive([0x91, 36, 2]);
  assert.equal(hits, 3);
});

test('action CC uses threshold crossings, consumes learning events and resets controller state', () => {
  let hits = 0;
  const r = createMidiRouter({
    nextCue() {
      hits++;
    },
  });
  r.learn('nextCue');
  r.receive([0xb5, 18, 24]);
  assert.equal(r.learning, 'nextCue');
  r.receive([0xb5, 18, 64]);
  r.receive([0xb5, 18, 127]);
  assert.equal(hits, 0);
  for (const val of [63, 69, 80, 64, 30, 127]) r.receive([0xb5, 18, val]);
  assert.equal(hits, 2);
  r.receive([0xb5, 121, 0]);
  r.receive([0xb5, 18, 127]);
  assert.equal(hits, 3);
});

test('one binding per device address, safe reassignment, cancel, clearing and isolated maps', () => {
  const changes = [];
  const r = createMidiRouter({}, (...args) => changes.push(args));
  r.learn('motion');
  r.receive([0xb0, 10, 36]);
  r.learn('hue');
  r.receive([0xb0, 10, 77]);
  assert.equal(changes.at(-1)[2], 'motion');
  assert.deepEqual(Object.keys(r.mappings), ['hue']);
  const state = r.mappings;
  state.hue.address = 9;
  assert.equal(r.mappings.hue.address, 10);
  r.learn('previousCue');
  r.learn(null);
  r.receive([0x90, 8, 99]);
  assert.equal(r.mappings.previousCue, undefined);
  r.clear('hue');
  assert.deepEqual(r.mappings, {});
  r.learn('hue');
  r.use({ intensity: { kind: 'cc', address: 5, channel: 2 } });
  assert.equal(r.learning, null);
  assert.deepEqual(Object.keys(r.mappings), ['intensity']);
});

test('stored profiles keep valid known target fields and tolerate invalid/unavailable storage', () => {
  const valid = { kind: 'cc', channel: 1, address: 22 };
  const settings = {
    version: 1,
    selected: 'pad',
    devices: [
      {
        id: 'pad',
        name: 'Drum',
        mappings: {
          intensity: valid,
          hue: valid,
          motion: { kind: 'note', channel: 3, address: 5 },
          bad: valid,
          togglePlay: { kind: 'note', channel: 1, address: 50 },
        },
      },
      { id: 'other', mappings: { scale: valid } },
      { id: 'other' },
      { name: 'missing' },
    ],
  };
  const clean = readMidiSettings({ getItem: () => JSON.stringify(settings) });
  assert.equal(clean.selected, 'pad');
  assert.deepEqual(
    clean.devices.map((d) => d.id),
    ['pad', 'other'],
  );
  assert.deepEqual(Object.keys(clean.devices[0].mappings), ['intensity', 'togglePlay']);
  for (const unavailable of [
    null,
    {
      getItem() {
        throw Error('blocked');
      },
    },
    { getItem: () => '{' },
  ]) {
    assert.deepEqual(readMidiSettings(unavailable), { version: 1, selected: '', devices: [] });
  }
});

class Port extends EventTarget {
  constructor(id) {
    super();
    this.id = id;
    this.name = 'Input ' + id;
    this.type = 'input';
    this.state = 'connected';
    this.opens = 0;
    this.closes = 0;
  }
  async open() {
    this.opens++;
    if (this.barrier) await this.barrier;
    return this;
  }
  async close() {
    this.closes++;
    return this;
  }
  send(bytes) {
    const e = new Event('midimessage');
    e.data = Uint8Array.from(bytes);
    this.dispatchEvent(e);
  }
}
class Access extends EventTarget {
  constructor(...ports) {
    super();
    this.inputs = new Map(ports.map((p) => [p.id, p]));
  }
  changed(port) {
    const e = new Event('statechange');
    e.port = port;
    this.dispatchEvent(e);
  }
}
const turn = () => new Promise((resolve) => setTimeout(resolve, 0));

test('explicit connection requests sysex false, remembers selected device and reattaches only that id', async () => {
  const first = new Port('first'),
    other = new Port('other'),
    access = new Access(first, other),
    requests = [],
    read = [];
  const link = createMidiConnection({
    requestAccess: async (o) => {
      requests.push(o);
      return access;
    },
    initialId: 'first',
    onMessage: (b) => read.push([...b]),
  });
  assert.deepEqual(requests, []);
  assert.equal(first.opens, 0);
  await link.connect();
  assert.deepEqual(requests, [{ sysex: false }]);
  assert.equal(first.opens, 1);
  assert.equal(other.opens, 0);
  first.send([0xb0, 6, 7]);
  other.send([0xb0, 6, 3]);
  assert.deepEqual(read, [[0xb0, 6, 7]]);
  first.state = 'disconnected';
  access.changed(first);
  await turn();
  assert.equal(link.snapshot().attached, false);
  first.send([0xb0, 6, 9]);
  assert.equal(read.length, 1);
  const replacement = new Port('first');
  access.inputs.set('first', replacement);
  access.changed(replacement);
  await turn();
  assert.equal(link.snapshot().attached, true);
  assert.equal(replacement.opens, 1);
  replacement.send([0xb0, 6, 88]);
  assert.deepEqual(read.at(-1), [0xb0, 6, 88]);
  assert.equal(requests.length, 1);
  await link.select('other');
  replacement.send([0x90, 8, 9]);
  other.send([0x90, 8, 10]);
  assert.deepEqual(read.at(-1), [0x90, 8, 10]);
  link.disconnect();
  other.send([0x90, 8, 99]);
  assert.equal(read.length, 3);
  access.changed(other);
  await turn();
  assert.equal(link.snapshot().authorized, false);
});

test('stale permission grants and stale port opens do not revive a disconnected controller', async () => {
  let grant, opened;
  const alpha = new Port('a'),
    beta = new Port('b'),
    access = new Access(alpha, beta),
    read = [];
  const link = createMidiConnection({
    requestAccess: () => new Promise((r) => (grant = r)),
    initialId: 'a',
    onMessage: (b) => read.push([...b]),
  });
  const pending = link.connect();
  link.disconnect();
  grant(access);
  await pending;
  assert.equal(link.snapshot().authorized, false);
  assert.equal(alpha.opens, 0);
  alpha.barrier = new Promise((r) => (opened = r));
  const second = link.connect();
  grant(access);
  await turn();
  await link.select('b');
  opened();
  await second;
  alpha.send([0xb0, 6, 1]);
  beta.send([0xb0, 6, 2]);
  assert.deepEqual(read, [[0xb0, 6, 2]]);
  assert.equal(link.snapshot().id, 'b');
  assert.ok(alpha.closes >= 1);
  link.dispose();
  beta.send([0xb0, 6, 3]);
  assert.equal(read.length, 1);
});

test('multiple available inputs wait for operator selection and permission failure is recoverable', async () => {
  const a = new Port('a'),
    b = new Port('b'),
    access = new Access(a, b);
  let calls = 0;
  const link = createMidiConnection({
    requestAccess: async () => {
      if (!calls++) {
        const e = Error();
        e.name = 'NotAllowedError';
        throw e;
      }
      return access;
    },
  });
  await link.connect();
  assert.match(link.snapshot().error, /denied/);
  assert.equal(link.snapshot().authorized, false);
  await link.connect();
  assert.equal(link.snapshot().authorized, true);
  assert.equal(link.snapshot().attached, false);
  assert.equal(a.opens + b.opens, 0);
  await link.select('b');
  assert.equal(link.snapshot().attached, true);
  link.dispose();
});
