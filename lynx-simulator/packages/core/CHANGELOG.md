# @lynx-js/lynx-simulator-core

## 0.0.12

### Patch Changes

- 9e5f444: Add the optional `resolveTarget` callback to `createSimulatorRuntime` to resolve custom protocols to HTTP(S) bundle URLs while preserving the original window target.
- b66de18: Use windowless rendering by default on Linux. Explicit requests for a visible Linux window return an error instead of crashing the simulator.

## 0.0.11

### Patch Changes

- cbe04a6: Support repeatable command options, including `--jsb` and `--native-extension` on `open`, and add `jsbContext` to page environments for passing data to JSB handlers.
- 9bb2bbc: Allow hosts to set default global props when opening a page.

## 0.0.10

### Patch Changes

- 489ca05: Support asynchronous resource mocks in JavaScript page environments, routed by the requesting Lynxtron window when the host provides a native window id.
