// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

import type { SimulatorDevTool, SimulatorRuntime } from '@lynx-js/lynx-simulator-core';
import { describe, expect, test, vi } from 'vitest';

import { createSimulatorCommandParser } from '../../../../shared/commands';
import { createInstanceRequestHandler } from '../handlers';

describe('instance command handler', () => {
  test.each([
    ['--window', 'existing', 'open --window is reserved but not implemented yet.'],
    ['--device', 'unknown', 'Unknown device: unknown.'],
  ])('rejects invalid %s before applying instance settings', async (flag, value, message) => {
    const prepareOpen = vi.fn();
    const open = vi.fn();
    const request = createInstanceRequestHandler({
      parser: createSimulatorCommandParser(),
      runtime: { getDevice: () => undefined } as unknown as SimulatorRuntime,
      pageEnvironment: { open, dispose: vi.fn() },
      instanceId: 'sim_test',
      integration: { prepareOpen },
      openDevToolSettingsWindow: vi.fn(),
      shutdownApplication: vi.fn(),
      writeLog: vi.fn(),
    });
    expect(
      await request({
        command: 'open',
        instanceId: 'sim_test',
        rawArgv: ['open', 'page.bundle', '--instance', 'sim_test', flag, value],
      })
    ).toMatchObject({ ok: false, message });
    expect(prepareOpen).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  test.each([
    ['omitted', [], undefined],
    ['explicit true', ['--windowless'], true],
    ['explicit false', ['--windowless=false'], false],
  ])('forwards %s windowless flag to pageEnvironment.open', async (_label, extraArgs, expected) => {
    const open = vi.fn(async () => ({
      id: 'win_1',
      getInfo: () => ({ id: 'win_1', status: 'loading' }),
    }));
    const request = createInstanceRequestHandler({
      parser: createSimulatorCommandParser(),
      runtime: { getDevice: () => undefined } as unknown as SimulatorRuntime,
      pageEnvironment: { open, dispose: vi.fn() } as never,
      instanceId: 'sim_test',
      openDevToolSettingsWindow: vi.fn(),
      shutdownApplication: vi.fn(),
      writeLog: vi.fn(),
    });
    expect(
      await request({
        command: 'open',
        instanceId: 'sim_test',
        rawArgv: ['open', 'page.bundle', '--instance', 'sim_test', ...extraArgs],
      })
    ).toMatchObject({ ok: true, instanceId: 'sim_test', windowId: 'win_1' });
    expect(open).toHaveBeenCalledWith(
      expect.objectContaining({
        target: 'page.bundle',
        window: expect.objectContaining({ windowless: expected }),
      })
    );
  });

  test('includes status fields supplied by the distribution', async () => {
    const label = 'test label';
    const handleRequest = createInstanceRequestHandler({
      parser: createSimulatorCommandParser(),
      runtime: { listWindows: () => [] } as unknown as SimulatorRuntime,
      pageEnvironment: { open: vi.fn(), dispose: vi.fn() },
      instanceId: 'sim_test',
      integration: { status: async () => ({ label }) },
      openDevToolSettingsWindow: vi.fn(),
      shutdownApplication: vi.fn(),
      writeLog: vi.fn(),
    });
    expect(
      await handleRequest({
        command: 'status',
        instanceId: 'sim_test',
        rawArgv: ['status', '--instance', 'sim_test'],
      })
    ).toMatchObject({ ok: true, label });
  });

  test('connects an existing instance to a remote DevTool', async () => {
    const calls: string[] = [];
    const runtime = createRuntimeMock(calls);
    const handleRequest = createInstanceRequestHandler({
      parser: createSimulatorCommandParser(),
      runtime,
      pageEnvironment: { open: vi.fn(), dispose: vi.fn() },
      instanceId: 'sim_123',
      openDevToolSettingsWindow: vi.fn(),
      shutdownApplication: vi.fn(),
      writeLog: vi.fn(),
    });

    await expect(
      handleRequest({
        command: 'connect-devtool',
        instanceId: 'sim_123',
        rawArgv: ['connect-devtool', 'ws://localhost:9222', '--instance', 'sim_123'],
      })
    ).resolves.toEqual({
      ok: true,
      instanceId: 'sim_123',
    });
    expect(calls).toEqual(['connectDevTool:ws://localhost:9222']);
  });
});

function createRuntimeMock(calls: string[]): SimulatorRuntime {
  const devTool: SimulatorDevTool = {
    async setDevToolEnabled(enabled) {
      calls.push(`setDevToolEnabled:${String(enabled)}`);
    },
    async isDevToolEnabled() {
      calls.push('isDevToolEnabled');
      return true;
    },
    async setLogBoxEnabled(enabled) {
      calls.push(`setLogBoxEnabled:${String(enabled)}`);
    },
    async isLogBoxEnabled() {
      calls.push('isLogBoxEnabled');
      return false;
    },
    async setOpenCardCallback() {},
    async connectDevTool(url) {
      calls.push(`connectDevTool:${url}`);
    },
  };
  return {
    devTool,
  } as unknown as SimulatorRuntime;
}
