import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { create } from 'tar';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { installPackages, lookupVersion } from '../npm';
import { prepareExtensions } from '../prepare';

vi.mock('../npm', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../npm')>()),
  lookupVersion: vi.fn(),
  installPackages: vi.fn(),
}));

let root: string;
const simulator = path.resolve(import.meta.dirname, '../../../..');
const prepare = (jsb: string[], native: string[] = []) =>
  prepareExtensions({ jsb, 'native-extension': native }, root, simulator);

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'simulator-extensions-'));
  vi.mocked(lookupVersion).mockResolvedValue('1.0.0');
  vi.mocked(installPackages).mockImplementation(async (directory) => {
    const { dependencies } = JSON.parse(
      await fs.readFile(path.join(directory, 'package.json'), 'utf8')
    );
    for (const [name, version] of Object.entries(dependencies)) {
      const target = path.join(directory, 'node_modules', name);
      if (String(version).startsWith('file:')) {
        expect(await fs.realpath(target)).toBe(String(version).slice(5));
      } else {
        await fs.mkdir(target, { recursive: true });
        await fs.writeFile(path.join(target, 'package.json'), JSON.stringify({ name, version }));
      }
    }
  });
});

afterEach(async () => {
  vi.resetAllMocks();
  await fs.rm(root, { recursive: true, force: true });
});

test('shares one complete install across concurrent requests and preserves each registration order', async () => {
  const a = 'first@1.0.0';
  const b = 'second@2.0.0';
  const [first, second] = await Promise.all([prepare([a, b, a], [b, a, b]), prepare([b, a])]);
  expect(first?.directory).toBe(second?.directory);
  const firstPackage = { name: 'first', version: '1.0.0' };
  const secondPackage = { name: 'second', version: '2.0.0' };
  expect(first?.jsb).toEqual([firstPackage, secondPackage]);
  expect(first?.native).toEqual([secondPackage, firstPackage]);
  expect(second?.jsb).toEqual([secondPackage, firstPackage]);
  expect(installPackages).toHaveBeenCalledTimes(1);
  expect(lookupVersion).not.toHaveBeenCalled();
});

test('refreshes a tag, rejects conflicts and falls back only for registry outages', async () => {
  const first = await prepare(['extra', 'extra@1.0.0']);
  expect(first?.jsb).toEqual([{ name: 'extra', version: '1.0.0' }]);
  vi.mocked(lookupVersion).mockResolvedValue('2.0.0');
  await expect(prepare(['extra', 'extra@1.0.0'])).rejects.toThrow(/Conflicting versions/);
  const current = await prepare(['extra']);
  expect(current?.jsb).toEqual([{ name: 'extra', version: '2.0.0' }]);
  const offline = Object.assign(new Error('npm view failed'), {
    stdout: JSON.stringify({ error: { code: 'ENOTFOUND' } }),
  });
  vi.mocked(lookupVersion).mockRejectedValue(offline);
  expect((await prepare(['extra@latest']))?.directory).toBe(current?.directory);
  for (const stdout of [
    JSON.stringify({ error: { code: 'E404' } }),
    JSON.stringify({ error: { code: 'UNKNOWN' } }),
    'npm error code ENOTFOUND',
  ]) {
    const error = Object.assign(new Error('npm view failed'), { stdout });
    vi.mocked(lookupVersion).mockRejectedValue(error);
    await expect(prepare(['extra'])).rejects.toBe(error);
  }
  expect(installPackages).toHaveBeenCalledTimes(2);
});

test('repairs a broken link under the same key and removes failed staging directories', async () => {
  const initial = await prepare(['extra@1.0.0']);
  const link = path.join(initial!.directory, 'node_modules/@lynx-js/lynxtron');
  await fs.unlink(link);
  vi.mocked(installPackages).mockRejectedValueOnce(new Error('install failed'));
  await expect(prepare(['extra@1.0.0'])).rejects.toThrow('install failed');
  expect(await fs.readdir(root)).toEqual([path.basename(initial!.directory)]);
  expect((await prepare(['extra@1.0.0']))?.directory).toBe(initial?.directory);
  expect((await fs.lstat(link)).isSymbolicLink()).toBe(true);
});

test.each([
  ['local', 'jsb', 'jsb'],
  ['local', 'native-extension', 'native'],
  ['HTTPS', 'jsb', 'jsb'],
  ['HTTPS', 'native-extension', 'native'],
] as const)(
  'installs a repacked %s tarball for --%s in a fresh directory for each launch',
  async (sourceType, option, list) => {
    const source = path.join(root, 'package');
    const archive = path.join(root, 'local package.tgz');
    const cache = path.join(root, 'extensions');
    const manifest = { name: '@example/local', version: '1.0.0' };
    await fs.mkdir(source);
    await fs.writeFile(path.join(source, 'package.json'), JSON.stringify(manifest));
    const { installPackages: install } = await vi.importActual<typeof import('../npm')>('../npm');
    vi.mocked(installPackages).mockImplementation(install);
    vi.stubEnv('npm_config_cache', path.join(root, 'npm-cache'));
    vi.stubEnv('npm_config_offline', 'true');

    const url = 'https://example.com/artifacts/download?build=latest';
    const remote = sourceType === 'HTTPS';
    const fetchArchive = vi.fn(async (requested: string) => {
      expect(requested).toBe(url);
      return new Response(new Uint8Array(await fs.readFile(archive)));
    });
    if (remote) vi.stubGlobal('fetch', fetchArchive);
    const directories: string[] = [];
    try {
      for (const value of ['first', 'second']) {
        await fs.writeFile(path.join(source, 'value.txt'), value);
        await create({ file: archive, gzip: true, cwd: root }, ['package']);
        const result = await prepareExtensions(
          { [option]: remote ? [url, url] : [path.relative(process.cwd(), archive), archive] },
          cache,
          simulator
        );
        directories.push(result!.directory);
        expect(result?.temporary).toBe(true);
        expect(result?.[list]).toEqual([manifest]);
      }
      expect(directories[0]).not.toBe(directories[1]);
      const readValue = (directory: string) =>
        fs.readFile(path.join(directory, 'node_modules', manifest.name, 'value.txt'), 'utf8');
      expect(await Promise.all(directories.map(readValue))).toEqual(['first', 'second']);
      expect(fetchArchive).toHaveBeenCalledTimes(remote ? 2 : 0);
      expect(lookupVersion).not.toHaveBeenCalled();
      await expect(fs.access(cache)).rejects.toMatchObject({ code: 'ENOENT' });
      await expect(prepare(['@example/local@1.0.0'], [archive])).rejects.toThrow(
        /Conflicting sources/
      );
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      await Promise.all(
        directories.map((directory) => fs.rm(directory, { recursive: true, force: true }))
      );
    }
  }
);

test('reports a failed tarball download before install', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 404 })));
  try {
    await expect(prepare(['https://example.com/download.tgz'])).rejects.toThrow(/HTTP 404/);
    expect(installPackages).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});
