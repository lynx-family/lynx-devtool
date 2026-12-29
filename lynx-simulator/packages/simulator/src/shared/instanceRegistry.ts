// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

import fs from 'node:fs';
import path from 'node:path';

import {
  getInstanceDirectory,
  getInstanceIpcEndpoint,
  getInstanceRecordPath,
  getInstancesDirectory,
  isValidInstanceId,
} from './paths';
import { isProcessRunning } from './process';

export interface InstanceRecord {
  instanceId: string;
  pid: number;
  ipcEndpoint: string;
  createdAt: number;
  updatedAt: number;
}

export function createInstanceId(): string {
  const suffix = Math.random().toString(36).slice(2, 8);
  return `sim_${Date.now().toString(36)}_${suffix}`;
}

export function readInstanceRecord(instanceId: string): InstanceRecord | undefined {
  if (!isValidInstanceId(instanceId)) {
    return undefined;
  }
  const file = getInstanceRecordPath(instanceId);
  if (!fs.existsSync(file)) {
    return undefined;
  }
  try {
    const record = parseInstanceRecord(JSON.parse(fs.readFileSync(file, 'utf8')));
    // A copied checkout may contain an otherwise valid record for a live
    // instance in the original project. Never route across that boundary.
    if (
      record &&
      process.env.LYNX_SIMULATOR_PROJECT_ROOT &&
      (record.instanceId !== instanceId ||
        record.ipcEndpoint !== getInstanceIpcEndpoint(instanceId))
    )
      return undefined;
    return record;
  } catch {
    return undefined;
  }
}

function parseInstanceRecord(value: unknown): InstanceRecord | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }

  const record = value as Partial<InstanceRecord>;
  if (
    typeof record.instanceId !== 'string' ||
    typeof record.pid !== 'number' ||
    typeof record.ipcEndpoint !== 'string' ||
    typeof record.createdAt !== 'number' ||
    typeof record.updatedAt !== 'number'
  ) {
    return undefined;
  }

  return {
    instanceId: record.instanceId,
    pid: record.pid,
    ipcEndpoint: record.ipcEndpoint,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

export function writeInstanceRecord(record: InstanceRecord): void {
  fs.mkdirSync(getInstanceDirectory(record.instanceId), { recursive: true });
  fs.writeFileSync(
    getInstanceRecordPath(record.instanceId),
    `${JSON.stringify(record, null, 2)}\n`
  );
}

export function removeInstanceDirectory(instanceId: string): void {
  if (process.env.LYNX_SIMULATOR_PROJECT_ROOT && process.platform !== 'win32') {
    const endpoint = getInstanceIpcEndpoint(instanceId);
    if (checkSocketDirectory(path.dirname(endpoint))) fs.rmSync(endpoint, { force: true });
  }
  fs.rmSync(getInstanceDirectory(instanceId), {
    force: true,
    recursive: true,
  });
}

export function prepareInstanceSocket(instanceId: string): void {
  fs.mkdirSync(getInstanceDirectory(instanceId), { recursive: true });

  if (process.platform === 'win32') {
    return;
  }

  const endpoint = getInstanceIpcEndpoint(instanceId);
  if (process.env.LYNX_SIMULATOR_PROJECT_ROOT) {
    const directory = path.dirname(endpoint);
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    checkSocketDirectory(directory);
  }
  fs.rmSync(endpoint, { force: true });
}

function checkSocketDirectory(directory: string): boolean {
  const stat = fs.lstatSync(directory, { throwIfNoEntry: false });
  if (!stat) return false;
  if (!stat.isDirectory() || stat.uid !== process.getuid!() || (stat.mode & 0o077) !== 0)
    throw new Error(
      `Expected a private simulator socket directory owned by the current user: ${directory}`
    );
  return true;
}

export function listInstanceIds(): string[] {
  const instancesDirectory = getInstancesDirectory();
  if (!fs.existsSync(instancesDirectory)) {
    return [];
  }

  return fs
    .readdirSync(instancesDirectory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && isValidInstanceId(entry.name))
    .map((entry) => entry.name)
    .sort();
}

export function listActiveInstanceIds(): Set<string> {
  const activeInstanceIds = new Set<string>();
  for (const name of listInstanceIds()) {
    const record = readInstanceRecord(name);
    if (record && isProcessRunning(record.pid)) {
      activeInstanceIds.add(name);
    }
  }

  return activeInstanceIds;
}
