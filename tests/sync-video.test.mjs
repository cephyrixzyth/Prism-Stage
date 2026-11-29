// Runs the Python checks for tempo_sync.py (Ableton Link, Pro DJ Link) and
// video_out.py (NDI, Spout, Syphon) so `node --test tests/*.test.mjs` covers them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const python = ['python', 'python3', 'py'].find((cmd) => spawnSync(cmd, ['--version'], { timeout: 3000 }).status === 0);

test('tempo followers and video outputs (Python)', { skip: !python && 'no Python' }, () => {
  const run = spawnSync(python, ['-m', 'unittest', 'tests/test_sync_video.py'], { cwd: root, encoding: 'utf8', timeout: 60000 });
  assert.equal(run.status, 0, run.stderr + run.stdout);
});
