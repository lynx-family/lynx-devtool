import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

const INSTANCE_ID_PATTERN = /^[a-zA-Z0-9_-]+$/;

export function getUserDataDirectory(): string {
  return path.join(os.homedir(), '.lynx-simulator');
}

export function getSimulatorDataDirectory(): string {
  const root = process.env.LYNX_SIMULATOR_PROJECT_ROOT;
  return root ? path.join(root, '.lynx-simulator') : getUserDataDirectory();
}

export function getInstancesDirectory(): string {
  return path.join(getSimulatorDataDirectory(), 'instances');
}

export function isValidInstanceId(instanceId: string): boolean {
  return typeof instanceId === 'string' && INSTANCE_ID_PATTERN.test(instanceId);
}

export function getInstanceDirectory(instanceId: string): string {
  assertValidInstanceId(instanceId);
  return path.join(getInstancesDirectory(), instanceId);
}

export function getInstanceRecordPath(instanceId: string): string {
  return path.join(getInstanceDirectory(instanceId), 'instance.json');
}

export function getInstanceIpcEndpoint(instanceId: string): string {
  assertValidInstanceId(instanceId);
  const root = process.env.LYNX_SIMULATOR_PROJECT_ROOT;
  if (root) {
    // Unix socket paths have a small byte limit, independent of checkout depth.
    const key = createHash('sha256')
      .update(root)
      .update('\0')
      .update(instanceId)
      .digest('hex')
      .slice(0, 32);
    return process.platform === 'win32'
      ? `\\\\.\\pipe\\lynx-simulator-${key}`
      : path.join('/tmp', `lynx-simulator-${process.getuid!()}`, key);
  }
  if (process.platform === 'win32') {
    return `\\\\.\\pipe\\lynx-simulator-${instanceId}`;
  }
  return path.join(getInstanceDirectory(instanceId), 'ipc.sock');
}

export function getLogsDirectory(): string {
  return path.join(getSimulatorDataDirectory(), 'logs');
}

export function getOperationsLogDirectory(): string {
  return path.join(getLogsDirectory(), 'operations');
}

export function getInstanceLogsDirectory(): string {
  return path.join(getLogsDirectory(), 'instances');
}

export function getInstanceLogPath(instanceId: string): string {
  assertValidInstanceId(instanceId);
  return path.join(getInstanceLogsDirectory(), `${instanceId}.jsonl`);
}

function assertValidInstanceId(instanceId: string): void {
  if (!isValidInstanceId(instanceId)) {
    throw new Error(`Invalid simulator instance ID: ${instanceId}`);
  }
}
