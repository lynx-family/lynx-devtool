// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

import { strict as assert } from 'node:assert';
import { test, beforeEach, afterEach, describe } from 'node:test';
import * as sinon from 'sinon';
import {
  AutomaticSessionSelection,
  HostSessionVisibility,
  shouldSelectLatestSession as select
} from '../src/sessionSelection';
test('list refresh and reordering preserve a manual selection', () => {
  assert.equal(select([3, 2, 1], new Set([1, 2, 3]), 2, true, false), false);
});
test('only a new latest card triggers autofocus', () => {
  assert.equal(select([4, 3, 2], new Set([2, 3]), 2, true, false), true);
  assert.equal(select([4, 3, 2], new Set([2, 3]), 2, false, false), false);
  assert.equal(select([4, 3, 2], new Set([2, 3]), 2, true, true), false);
});
test('missing or filtered selection falls back even when autofocus is disabled', () => {
  assert.equal(select([3], new Set([2, 3]), 2, false, true), true);
  assert.equal(select([3], new Set([3]), undefined, false, false), true);
});

describe('automatic session selection', () => {
  let pending: AutomaticSessionSelection;
  let clock: sinon.SinonFakeTimers;
  beforeEach(() => {
    clock = sinon.useFakeTimers();
    pending = new AutomaticSessionSelection();
  });
  afterEach(() => {
    pending.cancel();
    sinon.restore();
  });

  test('a burst initializes only the settled destination', () => {
    const commit = sinon.stub();
    pending.schedule('device:1', () => commit(1));
    clock.tick(300);
    pending.schedule('device:2', () => commit(2));
    clock.tick(300);
    pending.schedule('device:3', () => commit(3));
    clock.tick(499);
    assert.equal(commit.callCount, 0);
    clock.tick(1);
    assert.deepEqual(commit.args, [[3]]);
  });

  test('unchanged list refreshes do not extend the wait', () => {
    const commit = sinon.stub();
    pending.schedule('device:1', commit);
    clock.tick(400);
    pending.schedule('device:1', commit);
    clock.tick(100);
    assert.equal(commit.callCount, 1);
  });

  test('continuous new sessions have a bounded wait', () => {
    const commit = sinon.stub();
    for (let id = 1; id <= 5; id++) {
      pending.schedule(`device:${id}`, () => commit(id));
      clock.tick(300);
    }
    assert.deepEqual(commit.args, [[5]]);
    clock.tick(1000);
    assert.equal(commit.callCount, 1);
  });

  test('manual focus, pinning, or disconnect cancels the pending destination', () => {
    const commit = sinon.stub();
    pending.schedule('device:1', commit);
    pending.cancel();
    clock.tick(2000);
    assert.equal(commit.callCount, 0);
    pending.schedule('device:2', commit);
    clock.tick(500);
    assert.equal(commit.callCount, 1);
  });
});

describe('host preview visibility', () => {
  const client = 42;
  let visibility: HostSessionVisibility;
  beforeEach(() => {
    visibility = new HostSessionVisibility();
  });

  test('prefers a new visible session when the selected card disappears, even while the old session is registered', () => {
    visibility.observe(client, 10, [10, 11]);
    visibility.observe(client, 10, []);
    visibility.observe(client, 10, [20, 21]);
    assert.equal(visibility.hasMovedOffscreen(client, 10), true);
    assert.equal(visibility.firstVisible(client, [25, 21, 20, 10]), 21);
    visibility.observe(client, 10, [10, 20, 21]);
    assert.equal(visibility.hasMovedOffscreen(client, 10), false);
  });

  test('preserves a deliberate selection outside the preview and ignores other devices', () => {
    visibility.observe(client, 10, [10]);
    visibility.observe(client, 10, [20]);
    visibility.select(client, 10, false);
    visibility.observe(client, 10, [20, 30]);
    assert.equal(visibility.hasMovedOffscreen(client, 10), false);
    assert.equal(visibility.firstVisible(client + 1, [20, 30]), undefined);
  });

  test('moves an initial automatic selection to a visible card when the first preview arrives', () => {
    visibility.select(client, 10, true);
    visibility.observe(client, 10, [20]);
    assert.equal(visibility.hasMovedOffscreen(client, 10), true);
    visibility.clear();
    assert.equal(visibility.hasMovedOffscreen(client, 10), false);
  });
});
