// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

import type { CardBounds } from './geometry';
import type { HostMessage, ScreencastOptions } from './protocol';

type Point = { x: number; y: number };
type Pick = { selected?: number; point: Point; cards: CardBounds[]; isolated: boolean; clientId: number };
type Result = Omit<CardBounds, 'sessionId'>;

// One click supersedes every pending hover. Only the most recent queued move is sampled.
export class ElementPicker {
  private nextId = 0;
  private pending?: { id: number; hover: boolean };
  private queued?: Pick;
  private timer?: ReturnType<typeof setTimeout>;
  private timeout?: ReturnType<typeof setTimeout>;
  private readonly ratios = new Map<number, Promise<number>>();

  private readonly options: ScreencastOptions;
  private readonly inspectCard: (requestId: number, point: Point) => void;
  private readonly show: (element?: Result, missed?: boolean) => void;

  constructor(
    options: ScreencastOptions,
    inspectCard: (requestId: number, point: Point) => void,
    show: (element?: Result, missed?: boolean) => void
  ) {
    this.options = options;
    this.inspectCard = inspectCard;
    this.show = show;
  }

  reset() {
    this.cancel();
    this.ratios.clear();
  }

  leave() {
    if (this.pending && !this.pending.hover) {
      return;
    }
    this.cancel();
    this.show();
  }

  isCurrent(id: number) {
    return this.pending?.id === id;
  }

  pick(pick: Pick, hover: boolean) {
    if (!hover) {
      this.cancel();
      this.issue(pick, false);
    } else if (!this.pending || this.pending.hover) {
      this.queued = pick;
      this.schedule();
    }
  }

  inspected(msg: HostMessage) {
    const pick = this.pending;
    if (!pick || msg.requestId !== pick.id) {
      return;
    }
    this.finish(pick.id);
    this.show(msg.bounds, !pick.hover && !msg.nodeId);
    if (!pick.hover && msg.nodeId && msg.selectedSession) {
      this.options.onInspectNode?.(msg.selectedSession, msg.nodeId);
    }
  }

  private cancel() {
    clearTimeout(this.timer);
    clearTimeout(this.timeout);
    this.timer = undefined;
    this.timeout = undefined;
    this.pending = undefined;
    this.queued = undefined;
  }

  private schedule() {
    if (!this.queued || this.timer || this.pending) {
      return;
    }
    this.timer = setTimeout(() => {
      this.timer = undefined;
      const pick = this.queued;
      this.queued = undefined;
      if (pick) {
        this.issue(pick, true);
      }
    }, 60);
  }

  private finish(id: number) {
    if (!this.isCurrent(id)) {
      return;
    }
    clearTimeout(this.timeout);
    this.pending = undefined;
    this.schedule();
  }

  private issue(pick: Pick, hover: boolean) {
    const id = ++this.nextId;
    this.pending = { id, hover };
    if (hover || pick.isolated) {
      this.timeout = setTimeout(() => this.finish(id), hover && pick.isolated ? 500 : 3000);
    }
    if (pick.isolated) {
      this.inspectCard(id, pick.point);
    } else {
      void this.inspectPage(pick, id, hover).finally(() => this.finish(id));
    }
  }

  private request(clientId: number, sessionId: number, method: string, params: Record<string, unknown>) {
    return this.options.transport.request({ clientId, sessionId, params: { method, params } }, 1000);
  }

  private pixelRatio(clientId: number, sessionId: number) {
    const cached = this.ratios.get(sessionId);
    if (cached) {
      return cached;
    }
    const pending = this.request(clientId, sessionId, 'Runtime.evaluate', {
      expression: 'typeof SystemInfo === "undefined" ? lynx.SystemInfo.pixelRatio : SystemInfo.pixelRatio',
      returnByValue: true,
      silent: true
    }).then((response) => {
      const scale = response?.result?.result?.value;
      if (typeof scale !== 'number' || !Number.isFinite(scale) || scale <= 0) {
        throw new Error('Missing pixel ratio');
      }
      return scale;
    });
    this.ratios.set(sessionId, pending);
    return pending.catch((error) => {
      if (this.ratios.get(sessionId) === pending) {
        this.ratios.delete(sessionId);
      }
      throw error;
    });
  }

  private async inspectPage({ point, cards, clientId, selected }: Pick, id: number, hover: boolean) {
    for (const { sessionId } of cards) {
      if (!this.isCurrent(id)) {
        return;
      }
      try {
        const scale = await this.pixelRatio(clientId, sessionId).catch((error) => {
          // A newly attached card may not have a runtime yet. The active view shares its display.
          if (!selected || selected === sessionId || !this.isCurrent(id)) {
            throw error;
          }
          return this.pixelRatio(clientId, selected);
        });
        if (!this.isCurrent(id)) {
          return;
        }
        const response = await this.request(clientId, sessionId, 'DOM.getNodeForLocation', {
          x: Math.floor(point.x / scale),
          y: Math.floor(point.y / scale)
        });
        if (!this.isCurrent(id)) {
          return;
        }
        const { backendNodeId, nodeId } = response?.result ?? {};
        if (!backendNodeId) {
          continue;
        }
        if (!hover) {
          this.options.onInspectNode?.(sessionId, backendNodeId);
          return;
        }
        const box = await this.request(clientId, sessionId, 'DOM.getBoxModel', { nodeId: nodeId || backendNodeId });
        if (!this.isCurrent(id)) {
          return;
        }
        const border = box?.result?.model?.border;
        if (!Array.isArray(border) || border.length !== 8 || !border.every(Number.isFinite)) {
          continue;
        }
        const xs = [border[0], border[2], border[4], border[6]];
        const ys = [border[1], border[3], border[5], border[7]];
        this.show({
          x: Math.min(...xs) * scale,
          y: Math.min(...ys) * scale,
          width: (Math.max(...xs) - Math.min(...xs)) * scale,
          height: (Math.max(...ys) - Math.min(...ys)) * scale
        });
        return;
      } catch {
        // A detached card must not prevent inspection of the next overlapping card.
      }
    }
    if (this.isCurrent(id)) {
      this.show();
    }
  }
}
