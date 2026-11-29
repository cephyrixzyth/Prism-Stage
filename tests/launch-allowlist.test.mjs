// The launcher serves runtime assets only, never Git metadata, tests or tools.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import http from 'node:http';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const python = ['python', 'python3', 'py'].find((cmd) => spawnSync(cmd, ['--version'], { timeout: 3000 }).status === 0);

function status(port, target) {
  return new Promise((resolve, reject) => {
    // Raw paths, so "..", "%2e" and backslashes reach the server unnormalized.
    const req = http.request({ host: '127.0.0.1', port, path: target, method: 'GET' }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on('error', reject);
    req.end();
  });
}

test('launcher serves runtime assets and refuses everything else', { skip: !python && 'no Python' }, async () => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn(python, ['launch.py', '--no-browser', '--port', String(port)], { cwd: root });
  try {
    let timer;
    await new Promise((resolve, reject) => {
      server.stdout.on('data', (d) => String(d).includes('ready') && resolve());
      server.on('exit', (code) => reject(new Error('launcher exited ' + code)));
      timer = setTimeout(() => reject(new Error('launcher did not start')), 10000);
    }).finally(() => clearTimeout(timer));
    const served = [
      '/',
      '/index.html',
      '/app.js',
      '/receiver.html',
      '/factory-milk-decks.json',
      '/docs/milk-lab.md',
      '/examples/five-windows.prism.json',
      '/examples/sprites/prism-beacon.png',
      '/fonts/dm-sans.ttf',
      '/vendor/butterchurn-2.6.7.min.js',
      '/vendor/mediapipe/vision_bundle.mjs',
      '/vendor/mediapipe/vision_wasm_internal.wasm',
      '/vendor/mediapipe/selfie_segmenter.tflite',
      '/evidence/ember-arc-renderers.png',
      '/index.html?v=1',
    ];
    const refused = [
      '/.git/HEAD',
      '/.git/config',
      '/.gitignore',
      '/launch.py',
      '/bridge.py',
      '/README.md',
      '/tests/studio-smoke.cjs',
      '/tools/build-portable.py',
      '/docs/history/zonefire/README.md',
      '/docs/',
      '/examples/',
      '/vendor/SOURCES.md',
      '/vendor/mediapipe/',
      '/vendor/mediapipe/LICENSE',
      '/%2e%2e/%2e%2e/etc/passwd',
      '/docs/..%2f.git/config',
      '/thumbs/%5c..%5c.git%5cHEAD',
      '/missing.js',
    ];
    for (const target of served) assert.equal(await status(port, target), 200, target);
    for (const target of refused) assert.equal(await status(port, target), 404, target);
  } finally {
    server.kill();
  }
});
