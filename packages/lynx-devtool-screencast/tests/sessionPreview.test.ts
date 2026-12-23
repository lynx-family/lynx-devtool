// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

import { strict as assert } from 'node:assert';
import { test, afterEach } from 'node:test';
import * as sinon from 'sinon';
import { SessionPreviewRequests, shouldProbeHostPreview } from '../src/sessionPreview';

for (const sdk of ['3.4.0', '4.4.99', '4.5.0', '4.5.27', 'v4.5.34']) {
  test(`stable SDK ${sdk} uses legacy capture immediately`, () => {
    assert.equal(shouldProbeHostPreview(sdk), false);
  });
}

for (const sdk of [
  '4.6.0',
  '4.10.1',
  '5.0.0',
  '4.5.0-alpha.75.ci-11982288',
  '4.6.0-alpha.40.ci-12536200',
  '0.0.1',
  '1.4.0',
  undefined,
  '',
  'unknown'
]) {
  test(`new or ambiguous SDK ${sdk} still probes host support`, () => {
    assert.equal(shouldProbeHostPreview(sdk), true);
  });
}

afterEach(() => sinon.restore());

test('repeated hover does not queue duplicate native captures; a lost event can retry', () => {
  const clock = sinon.useFakeTimers();
  const previews = new SessionPreviewRequests();
  const send = sinon.spy(() => Promise.resolve());
  previews.request(1, 2, send);
  previews.request(1, 2, send);
  clock.tick(4999);
  previews.request(1, 2, send);
  assert.equal(send.callCount, 1);
  clock.tick(1);
  previews.request(1, 2, send);
  assert.equal(send.callCount, 2);
});
test('device and session identity isolate requests; disconnect clears the gate', () => {
  const previews = new SessionPreviewRequests();
  const send = sinon.spy(() => Promise.resolve());
  previews.request(1, 2, send);
  previews.request(2, 1, send);
  assert.equal(send.callCount, 2);
  previews.clear();
  previews.request(1, 2, send);
  assert.equal(send.callCount, 3);
});
test('transport failure permits retry', async () => {
  const previews = new SessionPreviewRequests();
  const send = sinon.spy(() => Promise.reject(new Error('disconnected')));
  previews.request(1, 2, send);
  await Promise.resolve();
  previews.request(1, 2, send);
  assert.equal(send.callCount, 2);
  await Promise.resolve();
});
