import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { getCliMetricIdentity } from '../identity';

let home: string;
let project: string;
let installId: string;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'simulator-identity-'));
  project = path.join(home, 'project');
  installId = path.join(home, '.lynx-simulator', 'metrics', 'install-id');
  vi.stubEnv('HOME', home);
  vi.stubEnv('USERPROFILE', home);
  vi.stubEnv('GIT_CONFIG_GLOBAL', path.join(home, '.gitconfig'));
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  vi.stubEnv('GIT_CEILING_DIRECTORIES', fs.realpathSync.native(home));
  vi.stubEnv('LYNX_SIMULATOR_PROJECT_ROOT', project);
  fs.mkdirSync(project);
  execFileSync('git', ['init', '--quiet'], { cwd: project });
});

afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(home, { recursive: true, force: true });
});

test('prefers the selected project email, then falls back to global email', () => {
  const config = (...args: string[]) => execFileSync('git', ['config', ...args], { cwd: project });
  config('--global', 'user.email', 'Global@Example.TEST');
  config('--local', 'user.email', 'Project@Example.TEST');
  expect(getCliMetricIdentity()).toEqual({ source: 'git-email', uvId: 'project@example.test' });
  config('--local', 'user.email', '');
  expect(getCliMetricIdentity()).toEqual({ source: 'git-email', uvId: 'global@example.test' });
  vi.stubEnv('LYNX_SIMULATOR_PROJECT_ROOT', home); // Outside any repository.
  expect(getCliMetricIdentity()).toEqual({ source: 'git-email', uvId: 'global@example.test' });
  expect(fs.existsSync(installId)).toBe(false);
});

test('reuses the existing global install UUID when neither email is set', () => {
  const id = '72dd7881-33d3-40f4-93b6-f0e920e538d8';
  fs.mkdirSync(path.dirname(installId), { recursive: true });
  fs.writeFileSync(installId, id + '\n');
  execFileSync('git', ['config', 'user.name', 'Example'], { cwd: project });
  expect(getCliMetricIdentity()).toEqual({ source: 'install-id', uvId: id });
  expect(fs.readFileSync(installId, 'utf8')).toBe(id + '\n');
});

test('replaces an empty global install UUID file', () => {
  fs.mkdirSync(path.dirname(installId), { recursive: true });
  fs.writeFileSync(installId, '\n');
  const first = getCliMetricIdentity();
  expect(first.source).toBe('install-id');
  expect(first.uvId).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
  );
  expect(getCliMetricIdentity()).toEqual(first);
});
