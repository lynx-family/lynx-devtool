# @lynx-js/lynx-devtool-screencast

A browser controller for Android Lynx host preview. The SDK captures full JPEG
frames. The controller draws them on a canvas, acknowledges frames, tracks card
bounds and supports element picking. The application owns the connection, UI
and fallback to the Inspector's existing screencast. No runtime dependencies.

## Install a local build

From this package directory in a pnpm workspace with dependencies installed:

```sh
pnpm test
npm pack --pack-destination /tmp
```

In a separate npm project, install the tarball printed by the last command:

```sh
npm install --offline /tmp/lynx-js-lynx-devtool-screencast-0.0.0-local.0.tgz
```

## Module entry

Pass the existing debug connection through three transport methods. Use one
controller per canvas. Keep the controller when selecting another session.

```ts
import { createScreencast } from '@lynx-js/lynx-devtool-screencast';
import type { ScreencastOptions, ScreencastTarget } from '@lynx-js/lynx-devtool-screencast';

export function mountPreview(
  sdkVersion: string | undefined,
  target: ScreencastTarget,
  options: ScreencastOptions,
  useLegacyPreview: (clientId: number) => void,
) {
  const preview = createScreencast({ ...options, onUnavailable: useLegacyPreview });
  preview.start({ ...target, sdkVersion });
  return preview;
}
```

- `options.canvas` is an HTML canvas. Render labels and overlays from
  `options.onChange(state)`. Pass `onSelect` to switch the Inspector session.
- `transport.send(message)` sends a custom `LynxHostScreencast` message with
  `clientId`, `sessionId: -1` and `params`. Return a promise.
- `transport.request(message, timeoutMs)` sends a CDP request for element
  picking to the specified session. Resolve with the CDP response including
  its `result` field.
- `transport.subscribe(listener)` forwards incoming events in the form
  `{ data: { type: 'LynxHostScreencast', data: { client_id, message } } }`.
  The message may be an object or a JSON string. Return an unsubscribe function.

## Classic script entry

Copy `dist/screencast.iife.js` from the installed package to your renderer
assets and load it before the adapter script. This works with Node integration
disabled in Electron.

```html
<script src="./screencast.iife.js"></script>
<script src="./preview.js"></script>
```

```js
// preview.js — canvas, transport and callbacks are supplied by the renderer.
const preview = window.LynxScreencast.createScreencast({ canvas, transport, onChange, onUnavailable });
preview.start({ clientId, selected: sessionId, scope: 'window', hasLynxSession: true });
```

## Capability detection

Pass the device SDK version as `target.sdkVersion`. Known old releases call
`onUnavailable` without starting a host stream. Unknown versions and development
builds use the live handshake. The SDK advertises card and region support in
`started`. If neither is available, single mode defaults to cropping in the UI.
Set `singleFallback: 'legacy'` to request a fallback for that mode instead.
A busy host is reachable, so it does not count as a failed handshake.
The default probe retries at 2 seconds and times out at 3 seconds. A timeout
is remembered until the client or SDK version changes or the controller is replaced.

## Lifecycle

- Call `preview.selectSession(id)` when the selection changes. In window mode
  this keeps the current stream. Use `preview.setScope('single')` for a single
  card. When the SDK only supports window capture, crop the canvas in the UI
  using `getVisibleCardArea`.
- Forward pointer coordinates with `preview.point(event.clientX, event.clientY, hover)`
  or use `preview.pointInFrame(x, y, hover)` with coordinates normalized to
  the displayed image (0 to 1) in a separate viewer. Call `preview.leave()` on mouse exit.
- Use `preview.start(target)` to replace the full target, including whether a
  Lynx session exists. Call `preview.dispose()` on unmount or fallback to stop
  the stream, release timers and remove listeners.
