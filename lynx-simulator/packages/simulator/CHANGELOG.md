# @lynx-js/lynx-simulator

## 0.0.15

## 0.0.14

### Patch Changes

- b66de18: Use windowless rendering by default on Linux. Explicit requests for a visible Linux window return an error instead of crashing the simulator.
- Updated dependencies [9e5f444]
- Updated dependencies [b66de18]
  - @lynx-js/lynx-simulator-core@0.0.12

## 0.0.13

### Patch Changes

- 58b824b: Allow custom simulator distributions to add entries to the Settings menu.
- 9bb2bbc: Resolve relative paths in `open --instance` from the directory where the command is run.
- cbe04a6: Load JSB and native extension packages from npm, local `.tgz` files, or HTTPS tarball URLs with the repeatable `--jsb` and `--native-extension` options on `lynx-simulator open`. View their versions with `status --instance <id>`.
- 9d39594: Disable JavaScript source maps and omit the asset URL prefix in production builds of the simulator home page.
- Updated dependencies [cbe04a6]
- Updated dependencies [9bb2bbc]
  - @lynx-js/lynx-simulator-core@0.0.11

## 0.0.12

### Patch Changes

- 489ca05: Support asynchronous resource mocks in JavaScript page environments, routed by the requesting Lynxtron window when the host provides a native window id.
- Updated dependencies [489ca05]
  - @lynx-js/lynx-simulator-core@0.0.10
