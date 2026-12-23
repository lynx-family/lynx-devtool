// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

export interface CardBounds {
  sessionId: number;
  x: number;
  y: number;
  width: number;
  height: number;
}
export function cardContainsPoint(card: CardBounds, x: number, y: number): boolean {
  return x >= card.x && y >= card.y && x < card.x + card.width && y < card.y + card.height;
}

export function hitCards(cards: CardBounds[], x: number, y: number): CardBounds[] {
  return cards
    .filter((card) => cardContainsPoint(card, x, y))
    .sort((a, b) => a.width * a.height - b.width * b.height || a.sessionId - b.sessionId);
}

export function getVisibleCardArea(cards: CardBounds[], frameWidth: number, frameHeight: number) {
  const visibleCards = cards
    .map((card) => {
      const x = Math.max(0, card.x);
      const y = Math.max(0, card.y);
      return {
        sessionId: card.sessionId,
        x,
        y,
        width: Math.min(frameWidth, card.x + card.width) - x,
        height: Math.min(frameHeight, card.y + card.height) - y
      };
    })
    .filter((card) => card.width > 0 && card.height > 0);
  if (!visibleCards.length) {
    return undefined;
  }

  const x = Math.min(...visibleCards.map((card) => card.x));
  const y = Math.min(...visibleCards.map((card) => card.y));
  return {
    x,
    y,
    width: Math.max(...visibleCards.map((card) => card.x + card.width)) - x,
    height: Math.max(...visibleCards.map((card) => card.y + card.height)) - y,
    cards: visibleCards
  };
}
