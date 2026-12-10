import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import lockfile from 'proper-lockfile';
import { simulatorDistribution } from '../../shared/distribution';
import { findPackageRoot } from '../package';
import { installPackages } from './npm';

export function cacheKey(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export async function getProvidedPackages(simulatorRoot: string) {
  const require = createRequire(path.join(simulatorRoot, 'package.json'));
  return Promise.all(
    [simulatorDistribution.lynxtronPackage, simulatorDistribution.corePackage].map(async (name) => {
      const directory = await fs.realpath(findPackageRoot(require.resolve(name), name));
      const { version } = JSON.parse(
        await fs.readFile(path.join(directory, 'package.json'), 'utf8')
      );
      return { name, directory, version: version as string };
    })
  );
}

type ProvidedPackages = Awaited<ReturnType<typeof getProvidedPackages>>;

export interface ResolvedExtension {
  version: string;
  tarballSpec?: string;
}

async function isReady(
  directory: string,
  provided: ProvidedPackages,
  extensions: ReadonlyMap<string, ResolvedExtension>
): Promise<boolean> {
  try {
    await fs.access(path.join(directory, 'load.mjs'));
    for (const pkg of provided) {
      if ((await fs.realpath(path.join(directory, 'node_modules', pkg.name))) !== pkg.directory) {
        return false;
      }
    }
    for (const [name, { version }] of extensions) {
      const manifest = JSON.parse(
        await fs.readFile(path.join(directory, 'node_modules', name, 'package.json'), 'utf8')
      );
      if (manifest.name !== name || manifest.version !== version) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function prepareDirectory(
  directory: string,
  provided: ProvidedPackages,
  extensions: ReadonlyMap<string, ResolvedExtension>,
  offline: boolean
) {
  if (await isReady(directory, provided, extensions)) return;
  if (offline) {
    throw new Error(
      'Registry unavailable and the previously installed extension environment is missing or invalid.'
    );
  }
  const release = await lockfile.lock(directory, {
    realpath: false,
    retries: { retries: 180, minTimeout: 300, maxTimeout: 1000 },
  });
  try {
    if (await isReady(directory, provided, extensions)) return;
    const staging = await fs.mkdtemp(directory + '.tmp-');
    try {
      await installDirectory(staging, provided, extensions);
      await publishDirectory(staging, directory);
    } finally {
      await fs.rm(staging, { recursive: true, force: true });
    }
  } finally {
    await release();
  }
}

export async function prepareTemporaryDirectory(
  provided: ProvidedPackages,
  extensions: ReadonlyMap<string, ResolvedExtension>
) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'lynx-simulator-extensions-'));
  try {
    await installDirectory(directory, provided, extensions);
    // The launcher preloads cleanup.cjs with --require to delete this directory on process exit.
    await fs.writeFile(
      path.join(directory, 'cleanup.cjs'),
      "process.on('exit', () => require('node:fs').rmSync(__dirname, { recursive: true, force: true }));\n"
    );
    return directory;
  } catch (error) {
    await fs.rm(directory, { recursive: true, force: true });
    throw error;
  }
}

async function installDirectory(
  directory: string,
  provided: ProvidedPackages,
  extensions: ReadonlyMap<string, ResolvedExtension>
) {
  const dependencies = Object.fromEntries(
    Array.from(extensions, ([name, pkg]) => [name, pkg.tarballSpec ?? pkg.version])
  );
  for (const pkg of provided) {
    // An explicitly requested extension cannot take the name of a Simulator-provided package.
    if (Object.hasOwn(dependencies, pkg.name)) {
      throw new Error(`${pkg.name} is already provided by Simulator.`);
    }
    // Extensions can declare this package as a peer. Simulator provides it via a file: dependency.
    // Create the link before install to avoid a null target in npm 10.9.3's Link.matches.
    const link = path.join(directory, 'node_modules', pkg.name);
    await fs.mkdir(path.dirname(link), { recursive: true });
    await fs.symlink(pkg.directory, link, 'junction');
    dependencies[pkg.name] = 'file:' + pkg.directory;
  }
  console.error('[lynx-simulator] Installing extension packages…');
  await fs.writeFile(
    path.join(directory, 'package.json'),
    JSON.stringify({ private: true, dependencies })
  );
  await installPackages(directory);
  // Load extensions from this directory's node_modules.
  await fs.writeFile(
    path.join(directory, 'load.mjs'),
    'export const load = (name) => import(name);\n'
  );
  if (!(await isReady(directory, provided, extensions))) {
    throw new Error('Invalid installed packages or Simulator dependency links.');
  }
}

async function publishDirectory(staging: string, directory: string): Promise<void> {
  const old = directory + '.old-' + randomUUID();
  let moved = false;
  try {
    await fs.rename(directory, old);
    moved = true;
  } catch (error) {
    // On the first install there is no previous cache directory to move aside.
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  try {
    await fs.rename(staging, directory);
  } catch (error) {
    if (moved) await fs.rename(old, directory);
    throw error;
  }
  if (moved) await fs.rm(old, { recursive: true, force: true });
}
