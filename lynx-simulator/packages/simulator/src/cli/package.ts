import fs from 'node:fs';
import path from 'node:path';

import { simulatorDistribution } from '../shared/distribution';

const SIMULATOR_PACKAGE_NAME = simulatorDistribution.packageName;
const PAGE_ENV_GUIDE_PATH = path.join('resources', 'page-env', 'README.md');

let simulatorPackageRoot: string | undefined;

export function getSimulatorPackageRoot(): string {
  if (simulatorPackageRoot) {
    return simulatorPackageRoot;
  }
  if (!process.argv[1]) {
    throw new Error('Cannot find Lynx Simulator CLI entry.');
  }

  // process.argv[1] points to the CLI script that Node is running. It may be a
  // symlink such as /usr/local/bin/lynx-simulator, so resolve it first and then
  // walk upward to find this package's package.json.
  simulatorPackageRoot = findPackageRoot(
    fs.realpathSync.native(process.argv[1]),
    SIMULATOR_PACKAGE_NAME
  );
  return simulatorPackageRoot;
}

// npm and pnpm may hoist or symlink the bin. The nearest consumer manifest
// owns state; the resolved installation only tells us whether this is its CLI.
function findLocalProjectRoot(cwd: string): string | undefined {
  let project: string | undefined;
  for (let dir = cwd; ; dir = path.dirname(dir)) {
    if (!project && fs.existsSync(path.join(dir, 'package.json'))) project = dir;
    const installed = path.join(dir, 'node_modules', SIMULATOR_PACKAGE_NAME);
    if (fs.existsSync(path.join(installed, 'package.json'))) {
      if (!project) return undefined;
      const running = getSimulatorPackageRoot();
      return fs.realpathSync.native(installed) === running &&
        fs.realpathSync.native(project) !== running
        ? project
        : undefined;
    }
    if (dir === path.dirname(dir)) return undefined;
  }
}

export function getOpenPageEnvReference(): string {
  return `See ${getPageEnvGuidePath()} for the page-env format and examples.`;
}

export function getPageEnvGuidePath(): string {
  return path.join(getSimulatorPackageRoot(), PAGE_ENV_GUIDE_PATH);
}

/** Strip the launcher option before command parsing and metrics collection.
 * A detached desktop process inherits the chosen root, but relative page and
 * extension paths still resolve from the invoking directory.
 */
export function initializeProjectScope(argv: string[]): void {
  const option = '--project-root';
  const first = argv[0];
  let root: string | undefined;
  if (first === option || first?.startsWith(`${option}=`)) {
    argv.shift();
    root = first === option ? argv.shift() : first.slice(option.length + 1);
    if (!root) throw new Error('--project-root requires a project directory.');
  } else {
    root = process.env.LYNX_SIMULATOR_PROJECT_ROOT || findLocalProjectRoot(process.cwd());
  }
  if (root === undefined) return;
  if (!fs.statSync(root, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`Project directory does not exist or is not a directory: ${root}`);
  }
  // The IPC endpoint hashes this string. Preserve on-disk casing so aliases
  // of the same directory always reach the same instance.
  process.env.LYNX_SIMULATOR_PROJECT_ROOT = fs.realpathSync.native(root);
}

export function findPackageRoot(entry: string, packageName: string): string {
  // Walk upward from entry until the filesystem root, and return the first
  // directory whose package.json name matches packageName.
  let current = path.dirname(entry);
  while (current !== path.dirname(current)) {
    const packageJsonPath = path.join(current, 'package.json');
    if (fs.existsSync(packageJsonPath)) {
      const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
      if (packageJson.name === packageName) {
        return current;
      }
    }
    current = path.dirname(current);
  }
  throw new Error(`Cannot find package root for ${packageName}`);
}
