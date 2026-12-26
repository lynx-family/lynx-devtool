import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { getUserDataDirectory } from '../../shared/paths';
import type { CliMetricIdentity } from './types';

export function getCliMetricIdentity(): CliMetricIdentity {
  const email = readGitEmail();
  return email
    ? { source: 'git-email', uvId: email.toLowerCase() }
    : { source: 'install-id', uvId: readOrCreateInstallId() };
}

function readGitEmail(): string | undefined {
  // Read both scopes in one process, using the selected project even when
  // --project-root was passed from another repository. Git resolves includes.
  const result = spawnSync('git', ['config', '--null', '--show-scope', '--get-all', 'user.email'], {
    cwd: process.env.LYNX_SIMULATOR_PROJECT_ROOT || process.cwd(),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: 500,
  });
  if (result.status !== 0) return undefined;

  // Git emits scope/value pairs in precedence order (later values win).
  const fields = result.stdout.split('\0');
  let project: string | undefined;
  let global: string | undefined;
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const scope = fields[i];
    if (scope === 'local' || scope === 'worktree') project = fields[i + 1].trim();
    else if (scope === 'global') global = fields[i + 1].trim();
  }
  return project || global;
}

function readOrCreateInstallId(): string {
  // Preserve the UUID used by standalone global installs across all projects.
  const directory = path.join(getUserDataDirectory(), 'metrics');
  const file = path.join(directory, 'install-id');
  const readId = () => fs.readFileSync(file, 'utf8').trim().toLowerCase();
  let empty = false;
  try {
    const existing = readId();
    if (existing) return existing;
    empty = true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }

  fs.mkdirSync(directory, { recursive: true });
  const id = randomUUID();
  const temp = path.join(directory, `install-id.${id}.tmp`);
  try {
    fs.writeFileSync(temp, `${id}\n`, { mode: 0o600, flag: 'wx' });
    if (empty) {
      fs.renameSync(temp, file);
      return id;
    }
    // Publish a complete file without replacing another project's winner.
    try {
      fs.linkSync(temp, file);
      return id;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const existing = readId();
      if (!existing) throw new Error('Empty simulator install ID.');
      return existing;
    }
  } finally {
    fs.rmSync(temp, { force: true });
  }
}
