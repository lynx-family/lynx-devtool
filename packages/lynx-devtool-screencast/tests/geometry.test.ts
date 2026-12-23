// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { hitCards } from '../src/geometry';
test('scaled canvas coordinates select visible cards and retain overlapping candidates', () => {
  const cards = [
    { sessionId: 1, x: 10, y: 40, width: 100, height: 200 },
    { sessionId: 2, x: 20, y: 60, width: 40, height: 30 }
  ];
  assert.deepEqual(hitCards(cards, 25, 65).map((c) => c.sessionId), [2, 1]);
  assert.deepEqual(hitCards(cards, 110, 65), []);
  assert.deepEqual(hitCards(cards, 25, 120).map((c) => c.sessionId), [1]);
});
