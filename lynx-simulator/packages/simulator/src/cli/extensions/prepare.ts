import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { PreparedExtensions } from '../../shared/extensions';
import { getSimulatorDataDirectory } from '../../shared/paths';
import { getSimulatorPackageRoot } from '../package';
import {
  cacheKey,
  getProvidedPackages,
  prepareTemporaryDirectory,
  prepareDirectory,
  type ResolvedExtension,
} from './cache';
import {
  downloadTarball,
  isRegistryUnavailableError,
  lookupVersion,
  parsePackageSpec,
  type PackageRequest,
} from './npm';

export async function prepareExtensions(
  options: Record<string, unknown>,
  root = path.join(getSimulatorDataDirectory(), 'extensions'),
  simulatorRoot = getSimulatorPackageRoot()
): Promise<PreparedExtensions | undefined> {
  // 1. Collect package specs from --jsb and --native-extension. Download each HTTPS tarball once.
  const jsb = (options.jsb as string[] | undefined) ?? [];
  const native = (options['native-extension'] as string[] | undefined) ?? [];
  if (!jsb.length && !native.length) return;

  const parsed = new Map<string, PackageRequest>();
  let downloads: string | undefined;
  try {
    for (const input of new Set([...jsb, ...native])) {
      let source = input;
      if (/^https:\/\//i.test(input)) {
        downloads ??= await fs.mkdtemp(path.join(os.tmpdir(), 'lynx-simulator-downloads-'));
        source = path.join(downloads, randomUUID() + '.tgz');
        await downloadTarball(input, source);
      }
      parsed.set(input, await parsePackageSpec(source));
    }
    return await preparePackages(
      jsb.map((input) => parsed.get(input)!),
      native.map((input) => parsed.get(input)!),
      root,
      simulatorRoot
    );
  } finally {
    if (downloads) await fs.rm(downloads, { recursive: true, force: true });
  }
}

async function preparePackages(
  jsb: PackageRequest[],
  native: PackageRequest[],
  root: string,
  simulatorRoot: string
): Promise<PreparedExtensions> {
  const requests = new Map([...jsb, ...native].map((request) => [request.spec, request]));

  // 2. Resolve each package version and reject conflicting versions or sources for the same name.
  const provided = await getProvidedPackages(simulatorRoot);
  const environment = [provided, process.platform, process.arch];
  const uniqueRequests = [...requests.values()];
  const temporary = uniqueRequests.some((request) => request.fromTarball);
  // The index maps each requested spec to its installed version so tags and ranges
  // can reuse that version when the registry is unavailable.
  const index = temporary
    ? undefined
    : path.join(root, cacheKey([environment, [...requests.keys()].sort()]) + '.json');
  if (index) await fs.mkdir(root, { recursive: true });

  const selected = await resolveRequests(uniqueRequests, index);
  const extensions = new Map<string, ResolvedExtension>();
  for (const { request, version } of selected) {
    const previous = extensions.get(request.name);
    if (previous && previous.version !== version) {
      throw new Error(
        `Conflicting versions of ${request.name}: ${previous.version} and ${version}.`
      );
    }
    const tarballSpec = request.fromTarball ? request.spec : undefined;
    if (previous && previous.tarballSpec !== tarballSpec) {
      throw new Error(`Conflicting sources for ${request.name}.`);
    }
    extensions.set(request.name, { version, tarballSpec });
  }

  // 3. If any package is a tarball, install all extensions in a temporary directory.
  // For registry-only installs, sort by package name so different input orders share one cache entry.
  const offline = selected.some((result) => result.offline);
  let directory: string;
  if (temporary) {
    directory = await prepareTemporaryDirectory(provided, extensions);
  } else {
    const versions = Object.fromEntries(
      [...extensions]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, pkg]) => [name, pkg.version])
    );
    directory = path.join(root, cacheKey([environment, versions]));
    await prepareDirectory(directory, provided, extensions, offline);
  }

  // 4. Record installed versions for offline use when any request is a tag or range.
  // Skip the index if every request specifies an exact version.
  if (index && !offline && selected.some(({ request }) => !request.version)) {
    const temp = index + '.' + randomUUID();
    try {
      await fs.writeFile(
        temp,
        JSON.stringify(
          Object.fromEntries(selected.map(({ request, version }) => [request.spec, version]))
        )
      );
      await fs.rename(temp, index);
    } finally {
      await fs.rm(temp, { force: true });
    }
  }

  // 5. Return each package once per list, ordered by the first appearance of its name.
  const orderedPackages = (requests: PackageRequest[]) => {
    const names = new Set(requests.map(({ name }) => name));
    return Array.from(names, (name) => ({ name, version: extensions.get(name)!.version }));
  };
  console.error('[lynx-simulator] Extensions ready. Starting Simulator…');
  return {
    directory,
    ...(temporary && { temporary }),
    jsb: orderedPackages(jsb),
    native: orderedPackages(native),
  };
}

async function resolveRequests(requests: PackageRequest[], index: string | undefined) {
  const floating = requests.some((request) => !request.version);
  const cache = floating
    ? await fs.mkdtemp(path.join(index ? path.dirname(index) : os.tmpdir(), 'query-'))
    : undefined;
  try {
    // If one lookup fails, the others may still be writing to the shared npm cache.
    // Wait for every lookup before removing the directory in finally.
    const results = await Promise.allSettled(
      requests.map(async (request) => {
        // Only tags and ranges can resolve to a different version on the next launch.
        if (request.version) return { request, version: request.version, offline: false };
        try {
          const version = await lookupVersion(request.spec, cache!);
          console.error(`[lynx-simulator] ${request.spec} → ${version}`);
          return { request, version, offline: false };
        } catch (error) {
          // Temporary installs have no version index to fall back to when the registry is unavailable.
          if (!index || !isRegistryUnavailableError(error)) throw error;
          const previous = await fs.readFile(index, 'utf8').then(JSON.parse, () => undefined);
          const version = previous?.[request.spec];
          if (typeof version !== 'string') {
            throw new Error(
              `Registry unavailable; no previously installed version for ${request.spec}.`,
              { cause: error }
            );
          }
          console.error(
            `[lynx-simulator] Registry unavailable for ${request.spec}; using installed ${version}.`
          );
          return { request, version, offline: true };
        }
      })
    );
    return results.map((result) => {
      if (result.status === 'rejected') throw result.reason;
      return result.value;
    });
  } finally {
    if (cache) await fs.rm(cache, { recursive: true, force: true });
  }
}
