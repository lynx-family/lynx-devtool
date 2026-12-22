// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

// Desktop extension points.
//
// The public app has no native extensions and no built-in JSB implementations.
// A distribution replaces this module at build time to set up host extensions
// and to provide real JSB handlers. Page environment mocks still take priority
// over these handlers.

import type {
  JSBHandlerRegistration,
  SimulatorRuntime,
  SimulatorRuntimeOptions,
  ParsedCommandContext,
  PageEnvironmentOpenOptions,
} from '@lynx-js/lynx-simulator-core';

// Runs once when the desktop main process starts, before the runtime exists.
export function setupDesktopExtensions(): void {}

// Distributions can resolve additional target protocols before loading a page.
export const resolveTarget: SimulatorRuntimeOptions['resolveTarget'] = undefined;

// Returns the real JSB handlers used when a page environment has no mock.
export function createDesktopJSBHandlers(_runtime: SimulatorRuntime): JSBHandlerRegistration[] {
  return [];
}

export interface DesktopExtensionContext {
  runtime: SimulatorRuntime;
  /** Open a page with the current instance's environment and registered handlers. */
  openPage: SimulatorRuntime['open'];
  /** Check whether a loaded JSB extension provides this method. */
  hasJSBMethod(name: string): boolean;
  homeTarget: string;
  getInstanceId(): string | undefined;
  ensureInstance(): Promise<unknown>;
  getTheme(): 'light' | 'dark';
  getBackgroundColor(): string;
}

type CommandResponse = { ok: boolean; [key: string]: unknown };
export interface DesktopIntegration {
  realHandlers?: JSBHandlerRegistration[];
  prepareOpen?(
    options?: Record<string, unknown>,
    cwd?: string
  ): Promise<Pick<PageEnvironmentOpenOptions, 'defaultGlobalProps'>>;
  initializeHome?(): void;
  status?(): Promise<Record<string, unknown>>;
  commands?: Record<
    string,
    (parsed: ParsedCommandContext, standalone?: boolean) => Promise<CommandResponse>
  >;
  formatError?(error: unknown): { code: string; message: string };
  settingsMenu?: { label: string; click(): void }[];
  syncTheme?(): void;
  beforeShutdown?(): void;
  dispose?(): void;
}

export function createDesktopIntegration(_context: DesktopExtensionContext): DesktopIntegration {
  return {};
}
