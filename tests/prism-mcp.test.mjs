// prism_mcp.py keeps its own copies of the remote actions and live controls; they
// must match the studio's lists or an assistant is offered commands that do nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { ACTIONS } from '../settings.js';
import { TARGETS } from '../performance-model.js';
import { REMOTE_BLOCKED } from '../bridge-client.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const python = ['python', 'python3', 'py'].find((cmd) => spawnSync(cmd, ['--version'], { timeout: 3000 }).status === 0);

test('the MCP server offers exactly the remote actions and live controls', { skip: !python && 'Python not found' }, () => {
  const out = spawnSync(
    python,
    ['-I', '-c', 'import sys, json; sys.path.insert(0, sys.argv[1]); import prism_mcp as m; print(json.dumps([m.ACTIONS, m.CONTROLS]))', root],
    { encoding: 'utf8', timeout: 10000 },
  );
  assert.equal(out.status, 0, out.stderr);
  const [actions, controls] = JSON.parse(out.stdout);
  const ids = ACTIONS.map(([id]) => id).filter((id) => !REMOTE_BLOCKED.has(id));
  assert.deepEqual(actions, ids);
  assert.deepEqual(controls, TARGETS);
});
