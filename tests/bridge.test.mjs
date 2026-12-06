// The control bridge in launch.py: who may call it, OSC in, the phone remote's
// PIN, Art-Net output and PJ-Link. Uses real sockets on this computer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import http from 'node:http';
import dgram from 'node:dgram';
import net from 'node:net';
import crypto from 'node:crypto';
import { once } from 'node:events';
import { routeCommand, bridgeConfig, createBridge, REMOTE_BLOCKED } from '../bridge-client.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const python = ['python', 'python3', 'py'].find((cmd) => spawnSync(cmd, ['--version'], { timeout: 3000 }).status === 0);
const free = () => 20000 + Math.floor(Math.random() * 30000);

function request(port, target, options) {
  return beginRequest(port, target, options).done;
}

function beginRequest(port, target, { method = 'GET', headers = {}, body, defer = false } = {}) {
  let req;
  const done = new Promise((resolve, reject) => {
    if (body) headers = { ...headers, 'Content-Length': Buffer.byteLength(body) };
    req = http.request({ host: '127.0.0.1', port, path: target, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString();
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {}
        resolve({ status: res.statusCode, json, text });
      });
    });
    req.setTimeout(5000, () => req.destroy(new Error('Timed out requesting ' + target)));
    req.on('error', reject);
    if (defer) {
      req.flushHeaders();
      req.write(body.slice(0, 1));
    } else req.end(body);
  });
  return { done, finish: () => req.end(body.slice(1)), abort: () => req.destroy() };
}
const studio = { 'Content-Type': 'application/json', 'X-Prism-Bridge': '1' };
function configOptions(role, revision, config) {
  return {
    method: 'POST',
    headers: { ...studio, 'X-Prism-Studio': role.token ?? '', 'X-Prism-Config-Revision': revision },
    body: JSON.stringify(config),
  };
}
function osc(address, value) {
  const pad = (b) => Buffer.concat([b, Buffer.alloc(4 - (b.length % 4))]);
  const f = Buffer.alloc(4);
  f.writeFloatBE(value);
  return Buffer.concat([pad(Buffer.from(address)), pad(Buffer.from(',f')), f]);
}
async function launch() {
  const port = free();
  const server = spawn(python, ['launch.py', '--no-browser', '--port', String(port)], { cwd: root });
  let timer;
  await new Promise((resolve, reject) => {
    server.stdout.on('data', (d) => String(d).includes('ready') && resolve());
    server.on('exit', (code) => reject(new Error('launcher exited ' + code)));
    timer = setTimeout(() => reject(new Error('launcher did not start')), 10000);
  }).finally(() => clearTimeout(timer));
  return { port, server };
}

test('bridge API, OSC, remote PIN, Art-Net and PJ-Link', { skip: !python && 'no Python' }, async () => {
  const { port, server } = await launch();
  let stream, pj;
  const oscPort = free(),
    remotePort = free(),
    artnet = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  try {
    // Only this computer's studio page may call it.
    assert.equal((await request(port, '/api/info')).json.bridge, 1);
    assert.equal((await request(port, '/api/info', { headers: { Origin: 'http://evil.example' } })).status, 403);
    assert.equal((await request(port, '/api/info', { headers: { Host: 'evil.example:' + port } })).status, 403);
    const noHeader = await request(port, '/api/command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'action', id: 'blackout' }),
    });
    assert.equal(noHeader.status, 403);

    // The first studio stream is in charge of bridge configuration.
    stream = openStream(port, '/api/events');
    await until(() => stream.got.length === 1);
    const role = stream.got[0];
    const config = { osc: { enabled: true, port: oscPort }, remote: { enabled: true, port: remotePort }, pin: '2468' };
    const info = (await request(port, '/api/config', configOptions(role, 1, config))).json;
    assert.equal(info.osc.enabled, true);
    assert.equal(info.osc.error, '');
    assert.equal(info.pin, '2468');
    assert.equal(info.remote.error, '');

    // Commands from OSC, REST and the remote all reach the studio's stream.
    const udp = dgram.createSocket('udp4');
    try {
      await new Promise((resolve) => udp.bind(0, '127.0.0.1', resolve));
      const send = (address, value) => new Promise((resolve, reject) =>
        udp.send(osc(address, value), oscPort, '127.0.0.1', (err) => err ? reject(err) : resolve()),
      );
      await send('/prism/go', 1);
      await until(() => stream.got.length >= 2);
      await send('/prism/macro/2', 0.25);
      await until(() => stream.got.length >= 3);
      await send('/prism/go', 0); // release: ignored
    } finally {
      udp.close();
    }
    await request(port, '/api/command', { method: 'POST', headers: studio, body: JSON.stringify({ type: 'cue', index: 1 }) });
    const remote = await request(remotePort, '/api/command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Prism-Pin': '2468' },
      body: JSON.stringify({ type: 'set', target: 'look.dimmer', value: 0.5 }),
    });
    assert.equal(remote.status, 200);
    await until(() => stream.got.length >= 5);
    const [, ...got] = stream.got;
    // The first studio stream is told it is in charge of the bridge.
    assert.equal(role.kind, 'role');
    assert.equal(role.lead, true);
    assert.deepEqual(
      got.map((c) => [c.type, c.source]),
      [
        ['action', 'osc'],
        ['macro', 'osc'],
        ['cue', 'api'],
        ['set', 'remote'],
      ],
    );
    assert.equal(got[1].index, 1);
    assert.equal(got[1].value, 0.25);

    // The remote port serves only its page and a PIN-checked API.
    assert.equal((await request(remotePort, '/')).status, 200);
    assert.equal((await request(remotePort, '/app.js')).status, 404);
    assert.equal((await request(remotePort, '/api/state', { headers: { 'X-Prism-Pin': '1111' } })).status, 401);
    await request(port, '/api/state', { method: 'POST', headers: studio, body: JSON.stringify({ scene: 'Tidal Knot' }) });
    assert.equal((await request(remotePort, '/api/state?pin=2468')).json.scene, 'Tidal Knot');
    assert.equal((await request(port, '/api/command', { method: 'POST', headers: studio, body: '{"type":"cue","index":-4}' })).status, 400);

    // Art-Net: one ArtDmx packet per universe to the chosen address.
    artnet.bind(6454, '127.0.0.2');
    await once(artnet, 'listening', { signal: AbortSignal.timeout(5000) });
    await request(port, '/api/config', configOptions(role, 2, { dmx: { protocol: 'artnet', host: '127.0.0.2' } }));
    const frame = Buffer.alloc(4 + 512);
    frame.writeUInt16BE(3, 0);
    frame.writeUInt16BE(512, 2);
    frame[4] = 200;
    const [[msg], sent] = await Promise.all([
      once(artnet, 'message', { signal: AbortSignal.timeout(5000) }),
      request(port, '/api/dmx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'X-Prism-Bridge': '1' },
        body: frame,
      }),
    ]);
    assert.equal(sent.json.ok, true);
    assert.equal(msg.subarray(0, 8).toString('latin1'), 'Art-Net\0');
    assert.equal(msg.readUInt16LE(8), 0x5000);
    assert.equal(msg.readUInt16LE(14), 3);
    assert.equal(msg.readUInt16BE(16), 512);
    assert.equal(msg[18], 200);

    for (const count of [65, 256]) {
      const largePatch = Buffer.concat(Array.from({ length: count }, (_, universe) => {
        const entry = Buffer.from(frame);
        entry.writeUInt16BE(universe, 0);
        return entry;
      }));
      const large = await request(port, '/api/dmx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'X-Prism-Bridge': '1' },
        body: largePatch,
      });
      assert.equal(large.status, 200);
      assert.equal(large.json.ok, true);
      assert.equal(large.json.sent.length, count);
    }

    // PJ-Link with a password.
    pj = net.createServer((sock) => {
      sock.write('PJLINK 1 00112233\r');
      sock.once('data', (d) => {
        const text = d.toString();
        const want = crypto.createHash('md5').update('00112233secret').digest('hex');
        if (!text.startsWith(want)) return sock.end('PJLINK ERRA\r');
        const cmd = text.slice(32).trim();
        sock.end('%1' + cmd.slice(2, 6) + '=' + (cmd.endsWith('?') ? '1' : 'OK') + '\r');
      });
    });
    const pjPort = await new Promise((r) => pj.listen(0, '127.0.0.1', () => r(pj.address().port)));
    const ask = (password, command) =>
      request(port, '/api/pjlink', { method: 'POST', headers: studio, body: JSON.stringify({ host: '127.0.0.1', port: pjPort, password, command }) });
    assert.equal((await ask('wrong', 'power')).json.message, 'Wrong PJ-Link password');
    assert.deepEqual((await ask('secret', 'power')).json, { ok: true, reply: '1', message: 'On' });
    assert.equal((await ask('secret', 'shutterClose')).json.message, 'Done.');
    assert.equal((await ask('secret', 'selfDestruct')).json.ok, false);
  } finally {
    pj?.close();
    stream?.close();
    artnet.close();
    server.kill();
  }
});

test('remote commands route to the studio and refuse unknown ones', () => {
  const calls = [];
  const api = {
    actions: ['blackout', 'present', 'nextCue'],
    run: (id) => calls.push(['run', id]),
    takeCue: (i) => i < 2 && calls.push(['cue', i]),
    takeScene: () => false,
    setMacro: (i, v) => i < 8 && calls.push(['macro', i, v]),
    targets: new Map([['look.hue', { min: -180, max: 180 }]]),
    applyTarget: (t, v) => calls.push(['set', t, v]),
    showText: (t) => calls.push(['text', t]),
  };
  assert.equal(routeCommand({ type: 'action', id: 'blackout' }, api), '');
  assert.match(routeCommand({ type: 'action', id: 'present' }, api), /Unknown/);
  assert.ok(REMOTE_BLOCKED.has('present'));
  assert.match(routeCommand({ type: 'cue', index: 5 }, api), /no cue 6/);
  assert.equal(routeCommand({ type: 'set', target: 'look.hue', value: 0.75 }, api), '');
  assert.equal(routeCommand({ type: 'set', target: 'look.hue', value: 20, normalized: false }, api), '');
  assert.match(routeCommand({ type: 'set', target: 'nope', value: 1 }, api), /Unknown control/);
  assert.match(routeCommand({ type: 'scene', id: 'x' }, api), /not in this show/);
  assert.equal(routeCommand({ type: 'text', text: 'Hi' }, api), '');
  assert.deepEqual(calls, [
    ['run', 'blackout'],
    ['set', 'look.hue', 90],
    ['set', 'look.hue', 20],
    ['text', 'Hi'],
  ]);
  const cfg = bridgeConfig({
    'bridge.oscEnabled': true, 'bridge.oscPort': 9000, 'bridge.oscOutHost': '', 'bridge.oscOutPort': 9001,
    'bridge.remoteEnabled': false, 'bridge.remotePort': 4864, 'bridge.pin': '', 'dmx.protocol': 'sacn', 'dmx.host': '',
  });
  assert.equal(cfg.osc.port, 9000);
  assert.equal(cfg.dmx.protocol, 'sacn');
});

// Opens a raw event stream and collects events as they arrive.
function openStream(port, target) {
  const got = [];
  let ended = false;
  const req = http.get({ host: '127.0.0.1', port, path: target }, (res) => {
    let buf = '';
    res.on('data', (c) => {
      buf += c;
      for (let i; (i = buf.indexOf('\n\n')) >= 0; ) {
        const line = buf.slice(0, i).split('\n').find((l) => l.startsWith('data: '));
        buf = buf.slice(i + 2);
        if (line) got.push(JSON.parse(line.slice(6)));
      }
    });
    res.on('end', () => (ended = true));
  });
  req.on('error', () => (ended = true));
  return { got, close: () => req.destroy(), get ended() { return ended; } };
}
const until = async (check, ms = 3000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 25));
  }
};

test('one studio tab leads the bridge; PIN changes sign phones out; sACN universe 0 is reported', { skip: !python && 'no Python' }, async () => {
  const { port, server } = await launch();
  const remotePort = free();
  try {
    const a = openStream(port, '/api/events');
    await until(() => a.got.length);
    const b = openStream(port, '/api/events');
    await until(() => b.got.length);
    assert.deepEqual([a.got[0].kind, a.got[0].lead], ['role', true]);
    assert.deepEqual([b.got[0].kind, b.got[0].lead], ['role', false]);
    const send = (cmd) => request(port, '/api/command', { method: 'POST', headers: studio, body: JSON.stringify(cmd) });
    await send({ type: 'action', id: 'nextCue' });
    await until(() => a.got.some((e) => e.kind === 'command'));
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(b.got.filter((e) => e.kind === 'command').length, 0, 'the second tab must not take the cue too');
    // The leader closes: the second tab takes over and gets the next command.
    a.close();
    await until(() => b.got.some((e) => e.kind === 'role' && e.lead));
    await send({ type: 'action', id: 'prevCue' });
    await until(() => b.got.some((e) => e.kind === 'command' && e.id === 'prevCue'));
    const leader = b.got.find((e) => e.kind === 'role' && e.lead);

    // A phone signed in with the old PIN loses its stream when the PIN changes.
    let revision = 0;
    const cfg = (body) => request(port, '/api/config', configOptions(leader, ++revision, body));
    await cfg({ remote: { enabled: true, port: remotePort }, pin: '2468' });
    const phone = openStream(remotePort, '/api/stream?pin=2468');
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(phone.ended, false);
    await cfg({ pin: '1357' });
    await until(() => phone.ended);
    assert.equal((await request(remotePort, '/api/state?pin=2468')).status, 401);
    assert.equal((await request(remotePort, '/api/state?pin=1357')).status, 200);

    // sACN has no universe 0: say so instead of reporting success.
    await cfg({ dmx: { protocol: 'sacn', host: '127.0.0.1' } });
    const frame = Buffer.alloc(4 + 3);
    frame.writeUInt16BE(0, 0);
    frame.writeUInt16BE(3, 2);
    const sent = await request(port, '/api/dmx', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-Prism-Bridge': '1' },
      body: frame,
    });
    assert.equal(sent.json.ok, false);
    assert.match(sent.json.error, /universe 0/);
    b.close();
  } finally {
    server.kill();
  }
});

test('only the elected studio can configure the bridge and stale writes cannot overwrite a handoff', { skip: !python && 'no Python' }, async () => {
  const { port, server } = await launch();
  const first = openStream(port, '/api/events');
  let second, pending;
  try {
    await until(() => first.got.length);
    second = openStream(port, '/api/events');
    await until(() => second.got.length);
    const a = first.got[0], b = second.got[0];
    const config = (role, revision, value) => request(port, '/api/config', configOptions(role, revision, { pin: value }));
    assert.equal((await config(a, 1, '2468')).json.pin, '2468');
    assert.equal((await config(b, 1, '1357')).status, 403);
    assert.equal((await config({}, 1, '1357')).status, 403);
    assert.equal((await request(port, '/api/info')).json.pin, '2468');

    pending = beginRequest(port, '/api/config', { ...configOptions(a, 2, { pin: '9876' }), defer: true });
    first.close();
    await until(() => second.got.some((e) => e.kind === 'role' && e.lead));
    const elected = second.got.find((e) => e.kind === 'role' && e.lead);
    assert.equal((await config(elected, 2, '5555')).json.pin, '5555');
    pending.finish();
    assert.equal((await pending.done).status, 403);
    assert.equal((await config(elected, 1, '3333')).status, 409);
    assert.equal((await request(port, '/api/info')).json.pin, '5555');
  } finally {
    pending?.abort();
    if (pending) await pending.done.catch(() => {});
    first.close();
    second?.close();
    server.kill();
  }
});

test('studio waits for leadership, retries unchanged failed state, and previews when a phone joins', async (t) => {
  const calls = [];
  let stream, bridge, phones = 0, stateAttempts = 0, settingsChanged, resumeConfig;
  let values = {}, delayConfig = false;
  const previousEvents = globalThis.EventSource, previousDocument = globalThis.document;
  globalThis.EventSource = class {
    constructor() { stream = this; }
    close() {}
    role(lead, token) { this.onmessage({ data: JSON.stringify({ kind: 'role', lead, token, studios: 2 }) }); }
  };
  globalThis.document = {
    createElement: () => ({
      getContext: () => ({ drawImage() {} }),
      toBlob: (result) => result(new Blob(['jpeg'], { type: 'image/jpeg' })),
    }),
  };
  t.after(() => {
    bridge?.dispose();
    globalThis.EventSource = previousEvents;
    globalThis.document = previousDocument;
  });
  const fetchImpl = async (path, options) => {
    calls.push([path, options]);
    if (path === '/api/config' && delayConfig)
      await new Promise((resolve) => { resumeConfig = resolve; });
    if (path === '/api/state' && ++stateAttempts === 1)
      return new Response(null, { status: 503 });
    return Response.json({ bridge: 1, remoteClients: phones, ok: true });
  };
  bridge = createBridge({
    settings: {
      values: () => values,
      subscribe(fn) { settingsChanged = fn; return () => {}; },
      get: () => '10',
    },
    getState: () => ({ scene: 'Tidal Knot' }),
    onCommand: () => {},
    program: { width: 640, height: 360 },
    fetchImpl,
  });
  await until(() => stream);
  stream.role(false, 'second-tab');
  assert.equal(bridge.lead, false);
  assert.deepEqual(calls.map(([path]) => path), ['/api/info'], 'a follower must never post default config');
  stream.role(true, 'second-tab');
  await until(() => stateAttempts === 2);
  const config = calls.find(([path]) => path === '/api/config')[1];
  assert.equal(config.headers['X-Prism-Studio'], 'second-tab');
  assert.equal(calls.some(([path]) => path === '/api/preview'), false);

  phones = 1;
  await bridge.refresh();
  await until(() => calls.some(([path]) => path === '/api/preview'));
  assert.equal(bridge.status().remoteClients, 1);
  assert.equal(stateAttempts, 2, 'phone polling does not republish unchanged state');

  const configPosts = () => calls.filter(([path]) => path === '/api/config').map(([, req]) => req);
  delayConfig = true;
  for (const pin of ['3333', '4444', '5555']) {
    values = { 'bridge.pin': pin };
    settingsChanged(['bridge.pin']);
  }
  assert.equal(configPosts().length, 2, 'only one settings request is in flight');
  delayConfig = false;
  resumeConfig();
  await until(() => configPosts().length === 3);
  assert.deepEqual(configPosts().slice(1).map((r) => JSON.parse(r.body).pin), ['3333', '5555']);
  assert.deepEqual(configPosts().map((r) => Number(r.headers['X-Prism-Config-Revision'])), [1, 2, 3]);

  stream.onerror();
  assert.equal(bridge.lead, false);
  settingsChanged(['bridge.pin']);
  assert.equal(configPosts().length, 3, 'a disconnected studio waits for its next election');
  stream.role(true, 'reconnected-tab');
  await until(() => configPosts().length === 4);
  assert.equal(configPosts()[3].headers['X-Prism-Studio'], 'reconnected-tab');
  assert.equal(configPosts()[3].headers['X-Prism-Config-Revision'], '1');
});
