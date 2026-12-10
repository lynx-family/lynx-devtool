import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { JSBHandlerRegistration, SimulatorRuntime } from '@lynx-js/lynx-simulator-core';
import type { PreparedExtensions } from '../../../shared/extensions';

export async function loadExtensions(
  extensions: PreparedExtensions,
  runtime: SimulatorRuntime
): Promise<JSBHandlerRegistration[]> {
  const url = pathToFileURL(path.join(extensions.directory, 'load.mjs')).href;
  const { load } = await import(/* webpackIgnore: true */ url);
  const handlers: JSBHandlerRegistration[] = [];
  for (const { name, version } of extensions.native) {
    try {
      const module = await load(name);
      const extension = typeof module.setUp === 'function' ? module : module.default;
      if (typeof extension?.setUp !== 'function') throw new Error('Expected a setUp() export.');
      await runtime.registerNativeExtension({ name, setUp: () => extension.setUp() });
    } catch (error) {
      throw new Error(`Failed to load native extension ${name}@${version}: ${error}`, {
        cause: error,
      });
    }
  }
  for (const { name, version } of extensions.jsb) {
    try {
      const module = await load(name);
      const factory = module.createJSBHandlers ?? module.default?.createJSBHandlers;
      if (typeof factory !== 'function') throw new Error('Expected a createJSBHandlers() export.');
      const registrations = await factory();
      if (!Array.isArray(registrations)) throw new Error('Expected an array of JSB handlers.');
      for (const registration of registrations) {
        if (
          !registration ||
          typeof registration.name !== 'string' ||
          !registration.name ||
          typeof registration.handler !== 'function'
        ) {
          throw new Error('Expected a JSB registration with a name and handler function.');
        }
        handlers.push(registration);
      }
    } catch (error) {
      throw new Error(`Failed to load JSB package ${name}@${version}: ${error}`, {
        cause: error,
      });
    }
  }
  return handlers;
}
