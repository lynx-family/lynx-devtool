import { execFile } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Writable } from 'node:stream';
import { promisify } from 'node:util';
import npa from 'npm-package-arg';
import semver from 'semver';
import { list } from 'tar';

const exec = promisify(execFile);

async function runNpm(args: string[], cwd: string): Promise<string> {
  // On Windows, run npm-cli.js directly with Node to avoid escaping arguments for cmd.exe.
  const windows = process.platform === 'win32';
  const command = windows ? process.execPath : 'npm';
  if (windows) {
    const directories = [
      path.dirname(process.execPath),
      ...(process.env.PATH ?? '').split(path.delimiter),
    ];
    for (const directory of directories) {
      const entry = path.join(directory, 'node_modules/npm/bin/npm-cli.js');
      if (
        await fs.stat(entry).then(
          (stat) => stat.isFile(),
          () => false
        )
      ) {
        args = [entry, ...args];
        break;
      }
    }
    if (!args[0].endsWith('npm-cli.js')) throw new Error('Cannot find npm on PATH.');
  }
  const { stdout } = await exec(command, args, {
    cwd,
    windowsHide: true,
    maxBuffer: 8 * 1024 * 1024,
  });
  return stdout.trim();
}

export async function downloadTarball(source: string, destination: string): Promise<void> {
  const signal = AbortSignal.timeout(5 * 60_000);
  const response = await fetch(source, { signal });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error(`Failed to download extension ${source}: HTTP ${response.status}`);
  }
  await response.body.pipeTo(Writable.toWeb(createWriteStream(destination)), { signal });
}

export interface PackageRequest {
  name: string;
  spec: string;
  version: string | null;
  fromTarball?: true;
}

export async function parsePackageSpec(input: string): Promise<PackageRequest> {
  const spec = npa(input);
  if (spec.type === 'file' && !spec.name && spec.fetchSpec?.endsWith('.tgz')) {
    const tarball = await fs.realpath(spec.fetchSpec);
    const chunks: Buffer[] = [];
    await list({
      file: tarball,
      filter: (entry) => entry === 'package/package.json',
      onReadEntry: (entry) => entry.on('data', (chunk: Buffer) => chunks.push(chunk)),
    });
    if (!chunks.length) throw new Error(`Missing package/package.json in ${input}.`);
    const { name, version } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (
      typeof name !== 'string' ||
      npa(name).name !== name ||
      name.startsWith('-') ||
      !semver.valid(version)
    ) {
      throw new Error(`Invalid package name or version in ${input}.`);
    }
    return { name, spec: 'file:' + tarball, version, fromTarball: true };
  }
  if (!spec.name || spec.name.startsWith('-') || !['version', 'range', 'tag'].includes(spec.type)) {
    throw new Error(
      `Expected an npm package name or a .tgz archive (local path or HTTPS URL): ${input}`
    );
  }
  // npm-package-arg gives both "pkg" and "pkg@*" the range "*".
  // Resolve a bare name as "pkg@latest" and preserve an explicit range or tag.
  const selector = input === spec.name ? 'latest' : spec.rawSpec;
  return {
    name: spec.name,
    spec: `${spec.name}@${selector}`,
    version: spec.type === 'version' ? semver.valid(selector) : null,
  };
}

export async function lookupVersion(spec: string, queryCache: string): Promise<string> {
  // Use a fresh npm cache for each run so registry failures reach the caller.
  // The caller can then fall back to a version Simulator has already installed.
  const output = await runNpm(
    [
      'view',
      spec,
      'version',
      '--json',
      '--fetch-retries=0',
      '--fetch-timeout=5000',
      '--cache',
      queryCache,
    ],
    queryCache
  );
  const result: unknown = JSON.parse(output || 'null');
  const versions = (Array.isArray(result) ? result : [result]).filter(
    (v): v is string => typeof v === 'string' && !!semver.valid(v)
  );
  const version = versions.sort(semver.rcompare)[0];
  if (!version) throw new Error(`No version matches ${spec}.`);
  return version;
}

const registryUnavailableCodes = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNRESET',
  'ETIMEDOUT',
  'ECONNREFUSED',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'FETCH_ERROR',
  'E500',
  'E502',
  'E503',
  'E504',
  'ENOTCACHED',
]);

export function isRegistryUnavailableError(error: unknown): boolean {
  if (!(error instanceof Error) || !('stdout' in error) || typeof error.stdout !== 'string') {
    return false;
  }
  try {
    const code = JSON.parse(error.stdout)?.error?.code;
    return registryUnavailableCodes.has(code);
  } catch {
    return false;
  }
}

export async function installPackages(directory: string): Promise<void> {
  await runNpm(
    [
      'install',
      '--install-links=false',
      '--strict-peer-deps',
      '--legacy-peer-deps=false',
      '--force=false',
      '--global=false',
      '--omit=dev',
      '--no-audit',
      '--no-fund',
      '--workspaces=false',
    ],
    directory
  );
}
