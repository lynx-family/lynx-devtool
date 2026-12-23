// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

import { strict as assert } from 'node:assert';
import { test, beforeEach, afterEach } from 'node:test';
import * as sinon from 'sinon';
import { CHANNEL, createScreencast, initialScreencastState, type Screencast, type ScreencastTransport } from '../src';

const target = { clientId: 42, selected: 3 };
const cards = [{ sessionId: 8, x: 0, y: 0, width: 160, height: 200 }];
const frame = { event: 'frame', frameId: 3, width: 320, height: 640, data: 'jpeg', cards };
const send = sinon.stub().resolves();
const unsubscribe = sinon.stub();
const unavailable = sinon.stub();
const windowCards = sinon.stub();
const visible = sinon.stub();
const inspect = sinon.stub();
const request = sinon.stub();
const drawImage = sinon.stub();
const originalImage = global.Image;
const originalDocument = global.document;
let state = initialScreencastState();
let receive: Parameters<ScreencastTransport['subscribe']>[0], core: Screencast;
const images: HTMLImageElement[] = [];
const params = () => send.args.map(([x]) => x.params);
const latest = () => params()[send.args.length - 1];
function emit(message: Record<string, unknown>, clientId = 42) {
  receive({
    data: {
      type: CHANNEL,
      data: { client_id: clientId, message: JSON.stringify({ token: latest().token, ...message }) }
    }
  });
}
let clock: sinon.SinonFakeTimers;
beforeEach(() => {
  sinon.resetHistory();
  clock = sinon.useFakeTimers();
  global.document = new EventTarget() as Document;
  const canvas = {
    getContext: () => ({ drawImage }),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 320, height: 640 })
  } as unknown as HTMLCanvasElement;
  global.Image = class {
    naturalWidth = 320;
    naturalHeight = 640;
    constructor() {
      images.push(this as unknown as HTMLImageElement);
    }
  } as unknown as typeof Image;
  core = makePreview(canvas);
});
function makePreview(canvas: HTMLCanvasElement, singleFallback?: 'legacy') {
  return createScreencast({
    singleFallback,
    canvas,
    transport: {
      send,
      request,
      subscribe: (fn) => {
        receive = fn;
        return unsubscribe;
      }
    },
    onChange: (value) => {
      state = value;
    },
    onInspectNode: inspect,
    onUnavailable: unavailable,
    onWindowCardsChange: windowCards,
    onVisibleSessions: visible
  });
}
afterEach(() => {
  core.dispose();
  images.length = 0;
  global.Image = originalImage;
  global.document = originalDocument;
  clock.restore();
});

test('a silent SDK falls back after one retry despite unrelated traffic', () => {
  core.start(target);
  receive({ data: { type: CHANNEL, data: { client_id: 42, message: '{' } } });
  emit({ event: 'started', token: 'other' });
  emit({ event: 'started' }, 43);
  clock.tick(2999);
  assert.equal(unavailable.callCount, 0);
  assert.deepEqual(params().map((p) => p.method), ['start', 'start']);
  clock.tick(1);
  assert.deepEqual(unavailable.lastCall.args, [42]);
  core.dispose();
  clock.tick(10000);
  assert.equal(unavailable.callCount, 1);
  assert.equal(latest().method, 'stop');
  assert.equal(send.callCount, 3);
});
for (const event of ['started', 'busy', 'cards']) {
  test(`a matching ${event} keeps the host preview`, () => {
    core.start(target);
    emit({ event });
    clock.tick(8000);
    assert.equal(unavailable.callCount, 0);
  });
}
test('only probe active devices with Lynx sessions', () => {
  core.start({ ...target, hasLynxSession: false });
  clock.tick(5000);
  core.start(target);
  clock.tick(2000);
  core.start({ ...target, suspended: true });
  clock.tick(5000);
  core.start({ ...target, clientId: 9 });
  assert.equal(unavailable.callCount, 0);
  clock.tick(3000);
  assert.deepEqual(unavailable.args, [[9]]);
});
test('selection in window mode does not replace the lease and disposal is idempotent', () => {
  core.start(target);
  const { token } = latest();
  core.selectSession(8);
  core.dispose();
  core.dispose();
  assert.deepEqual(params(), [
    { method: 'start', token, mode: 'host', selectedSession: 0 },
    { method: 'stop', token }
  ]);
  assert.equal(unsubscribe.callCount, 1);
});
test('ack after drawing, reject decode errors and ignore late images', () => {
  core.start(target);
  emit({ ...frame, token: 'wrong' });
  assert.equal(images.length, 0);
  emit(frame);
  assert.deepEqual(state.cards, []);
  assert.equal(send.callCount, 1);
  images[0].onload?.(new Event('load'));
  assert.equal(drawImage.callCount, 1);
  assert.deepEqual(state.cards, cards);
  sinon.assert.match(latest(), { method: 'ack', frameId: 3, applied: true });
  emit({ ...frame, frameId: 4 });
  images[1].onerror?.(new Event('error'));
  sinon.assert.match(latest(), { method: 'ack', frameId: 4, applied: false });
  emit({ ...frame, frameId: 5 });
  const late = images[2].onload?.bind(images[2]);
  core.pause();
  late?.(new Event('load'));
  assert.equal(drawImage.callCount, 1);
  assert.equal(latest().method, 'stop');
});
test('window geometry excludes an offscreen card being inspected', () => {
  core.start({ ...target, scope: 'single' });
  emit({ event: 'started', streamId: 1, cardPreview: true });
  const card = { mode: 'card', selectedSession: 3, streamId: 2, cardPreview: true };
  emit({ ...card, event: 'started' });
  emit({ ...card, event: 'cards', cards, available: true });
  assert.deepEqual(windowCards.lastCall.args, [42, cards]);
  assert.deepEqual(visible.lastCall.args, [42, [3, 8]]);
  core.start({ ...target, suspended: true });
  assert.deepEqual(windowCards.lastCall.args, [42, undefined]);
});
test('renewal preserves the image until a new stream supersedes it', () => {
  core.start(target);
  emit({ event: 'started', streamId: 1 });
  emit({ ...frame, streamId: 1 });
  images[0].onload?.(new Event('load'));
  clock.tick(8000);
  emit({ event: 'started', streamId: 1 });
  assert.equal(state.frameReady, true);
  emit({ event: 'started', streamId: 2 });
  assert.equal(state.frameReady, false);
  emit({ ...frame, streamId: 1 });
  assert.equal(images.length, 1);
});
test('a late CDP reply cannot select an element on a different device', async () => {
  core.start({ ...target, inspectMode: true });
  emit(frame);
  images[0].onload?.(new Event('load'));
  request.resolves({ result: { result: { value: 2 } } });
  core.point(10, 10);
  core.start({ ...target, clientId: 99, inspectMode: true });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(request.callCount, 1);
  assert.equal(inspect.callCount, 0);
});

test('known old releases skip the host channel even when the selection changes', () => {
  core.start({ ...target, sdkVersion: '4.5.34' });
  core.selectSession(8);
  clock.tick(5000);
  assert.equal(send.callCount, 0);
  assert.deepEqual(unavailable.args, [[42]]);
  core.start({ ...target, sdkVersion: '4.5.34-alpha.1' });
  assert.equal(latest().method, 'start');
});

test('a timed-out probe is scoped to the current device', () => {
  core.start(target);
  clock.tick(3000);
  core.selectSession(8);
  assert.equal(latest().method, 'stop');
  core.start({ ...target, clientId: 9 });
  assert.equal(latest().method, 'start');
  emit({ event: 'started', streamId: 7, regionPreview: true }, 9);
  core.setScope('single');
  assert.equal(latest().mode, 'region');
  assert.equal(unavailable.callCount, 1);
});

test('single mode keeps window frames for consumers that can crop', () => {
  core.start({ ...target, scope: 'single' });
  emit({ event: 'started', streamId: 1 });
  emit({ ...frame, streamId: 1 });
  images[0].onload?.(new Event('load'));
  assert.equal(state.mode, 'host');
  assert.equal(state.frameReady, true);
  assert.equal(unavailable.callCount, 0);
});

test('normalized points pick in SDK pixels and suspension cancels a pending pick', () => {
  core.start({ ...target, scope: 'single', inspectMode: true });
  emit({ event: 'started', streamId: 1, cardPreview: true });
  const card = { mode: 'card', selectedSession: 3, streamId: 2, cardPreview: true };
  emit({ ...card, event: 'started' });
  emit({ ...frame, ...card, width: 600, height: 900 });
  images[0].onload?.(new Event('load'));
  core.pointInFrame(0.5, 0.25);
  sinon.assert.match(latest(), { method: 'inspect', x: 300, y: 225, selectedSession: 3 });
  const { requestId } = latest();
  core.start({ ...target, suspended: true });
  emit({ ...card, event: 'inspected', requestId, nodeId: 7 });
  assert.equal(latest().method, 'stop');
  assert.equal(inspect.callCount, 0);
});

test('legacy single-view fallback does not disable window preview', () => {
  core.dispose();
  core = makePreview({} as HTMLCanvasElement, 'legacy');
  core.start({ ...target, scope: 'single' });
  emit({ event: 'started', streamId: 1 });
  assert.equal(latest().method, 'stop');
  assert.deepEqual(unavailable.args, [[42]]);
  core.setScope('window');
  assert.equal(latest().method, 'start');
  assert.equal(latest().mode, 'host');
});
