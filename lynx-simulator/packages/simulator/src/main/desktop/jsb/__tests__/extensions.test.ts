import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { PreparedExtensions } from '../../../../shared/extensions';

let config: PreparedExtensions;
// Run the import with Node's loader; the ReactLynx Vitest environment
// intercepts dynamic imports and resolves them from its own setup module.
async function load() {
  const entry = pathToFileURL(path.resolve(import.meta.dirname, '../extensions.ts')).href;
  const script = `
    import { loadExtensions } from ${JSON.stringify(entry)};
    const runtime = { registerNativeExtension: ({ setUp }) => setUp() };
    const handlers = await loadExtensions(JSON.parse(process.argv[1]), runtime);
    console.log(JSON.stringify(handlers.map(({ handler }) => handler())));
  `;
  return promisify(execFile)(process.execPath, [
    '--input-type=module',
    '-e',
    script,
    JSON.stringify(config),
  ]);
}

beforeEach(async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'simulator-extension-loader-'));
  await fs.writeFile(path.join(directory, 'load.mjs'), 'export const load = name => import(name);');
  config = { directory, jsb: [], native: [] };
});

afterEach(async () => {
  await fs.rm(config.directory, { recursive: true, force: true });
});

async function addPackage(
  name: string,
  entry: string,
  source: string,
  kind: 'jsb' | 'native' = 'jsb'
) {
  const directory = path.join(config.directory, 'node_modules', name);
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(
    path.join(directory, 'package.json'),
    JSON.stringify({ name, exports: { import: './' + entry } })
  );
  await fs.writeFile(path.join(directory, entry), source);
  config[kind].push({ name, version: '1.0.0' });
}

test('registers the native extension with its exported setUp function', async () => {
  const marker = path.join(config.directory, 'setup.log');
  await addPackage(
    'example-native',
    'entry.mjs',
    `import { appendFileSync } from 'node:fs';
     export function setUp() { appendFileSync(${JSON.stringify(marker)}, 'called\\n'); }`,
    'native'
  );
  await load();
  expect(await fs.readFile(marker, 'utf8')).toBe('called\n');
});

test('loads import-only and CommonJS factories in order', async () => {
  await addPackage(
    'first',
    'entry.mjs',
    "export async function createJSBHandlers() { return [{ name: 'firstHandler', handler: () => 1 }]; }"
  );
  await addPackage(
    'second',
    'entry.cjs',
    "module.exports = { createJSBHandlers: () => [{ name: 'secondHandler', handler: () => 2 }] };"
  );
  const { stdout } = await load();
  expect(JSON.parse(stdout)).toEqual([1, 2]);
});

test('reports unsupported factories with their package version', async () => {
  await addPackage('old', 'entry.mjs', 'export default () => [];');
  await expect(load()).rejects.toThrow(/old@1.0.0.*createJSBHandlers/);
});
