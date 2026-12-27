import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, symlink, realpath, readFile, access, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { stageNextRuntime } from '../stage-next-runtime.js';

test('stages a regular Next build and repairs sandbox dependency links', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'orbin-next-test-'));
  try {
    const project = path.join(root, 'project');
    const build = path.join(project, '.next');
    const target = path.join(root, 'runtime');
    await mkdir(path.join(project, 'node_modules', 'example'), { recursive: true });
    await mkdir(path.join(build, 'node_modules'), { recursive: true });
    await mkdir(path.join(build, 'cache'), { recursive: true });
    await mkdir(path.join(build, 'standalone'), { recursive: true });
    await writeFile(path.join(build, 'BUILD_ID'), 'test');
    await writeFile(path.join(project, 'package.json'), '{}');
    await mkdir(path.join(project, 'public'), { recursive: true });
    await writeFile(path.join(project, 'public', 'private.ppk'), 'test');
    await writeFile(path.join(project, 'public', 'image.png'), 'test');
    await symlink('/missing/node_modules/example', path.join(build, 'node_modules', 'example'));
    await stageNextRuntime(project, build, target);
    assert.equal(await readFile(path.join(target, '.next', 'BUILD_ID'), 'utf8'), 'test');
    assert.equal(await realpath(path.join(target, '.next', 'node_modules', 'example')), await realpath(path.join(project, 'node_modules', 'example')));
    await assert.rejects(access(path.join(target, '.next', 'cache')));
    await assert.rejects(access(path.join(target, '.next', 'standalone')));
    await assert.rejects(access(path.join(target, 'public', 'private.ppk')));
    await access(path.join(target, 'public', 'image.png'));
    assert.match(await readFile(path.join(target, 'index.mjs'), 'utf8'), /dev: false/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
