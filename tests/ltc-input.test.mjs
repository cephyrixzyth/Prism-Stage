import assert from 'node:assert/strict';
import test from 'node:test';
import { mountLtcInput } from '../ltc-input.js';

function replaceGlobal(t, name, value) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, name, previous);
    else delete globalThis[name];
  });
}

function fixture(t) {
  const fields = {
    on: { checked: true },
    device: { value: '', replaceChildren() {} },
    status: { textContent: '' },
  };
  const requests = [];
  const contexts = [];
  const notices = [];
  replaceGlobal(t, 'document', {
    createElement: () => ({ querySelector: (selector) => fields[selector.split('"')[1]] }),
  });
  replaceGlobal(t, 'Option', class {});
  replaceGlobal(t, 'navigator', { mediaDevices: {
    async enumerateDevices() { return []; },
    getUserMedia() {
      const pending = Promise.withResolvers();
      requests.push(pending);
      return pending.promise;
    },
  } });
  replaceGlobal(t, 'AudioContext', class {
    worklet = Promise.withResolvers();
    audioWorklet = { addModule: () => this.worklet.promise };
    sampleRate = 48000;
    constructor() { contexts.push(this); }
    createMediaStreamSource() { return { connect() {} }; }
    close() { return Promise.resolve(); }
  });
  replaceGlobal(t, 'AudioWorkletNode', class {
    port = {};
    disconnect() {}
  });
  const input = mountLtcInput({ append() {} }, {
    receive() {}, arm() {}, notify: (message) => notices.push(message),
  });
  t.after(() => input.stop());
  return { fields, requests, contexts, notices, input };
}

test('disabling LTC releases a microphone granted after cancellation', async (t) => {
  const { fields, requests, contexts, notices } = fixture(t);
  let stops = 0;
  const starting = fields.on.onchange();
  fields.on.checked = false;
  await fields.on.onchange();
  requests[0].resolve({ getTracks: () => [{ stop: () => stops++ }] });
  // Let a broken implementation reach worklet initialization too.
  await Promise.resolve();
  contexts[0]?.worklet.resolve();
  await starting;
  assert.equal(stops, 1);
  assert.equal(contexts.length, 0);
  assert.equal(fields.status.textContent, '');
  assert.deepEqual(notices, []);
});

test('a stale LTC worklet error cannot disable the replacement input', async (t) => {
  const { fields, requests, contexts, notices, input } = fixture(t);
  let oldStops = 0, newStops = 0;
  const first = fields.on.onchange();
  requests[0].resolve({ getTracks: () => [{ stop: () => oldStops++ }] });
  await Promise.resolve();
  fields.device.value = 'replacement';
  fields.device.onchange();
  requests[1].resolve({ getTracks: () => [{ stop: () => newStops++ }] });
  await Promise.resolve();
  contexts[1].worklet.resolve();
  await Promise.resolve();
  contexts[0].worklet.reject(new Error('old worklet was closed'));
  await first;
  assert.equal(fields.on.checked, true);
  assert.equal(oldStops, 1);
  assert.equal(newStops, 0);
  assert.equal(fields.status.textContent, 'Listening for LTC…');
  assert.deepEqual(notices, []);
  input.stop();
  assert.equal(newStops, 1);
});
