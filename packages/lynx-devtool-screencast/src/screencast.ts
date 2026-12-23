// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

import { hitCards, type CardBounds } from './geometry';
import {
  CHANNEL,
  readHostMessage,
  type ScreencastOptions,
  type ScreencastTarget,
  type PreviewQuality,
  type PreviewStatus,
  type PreviewTarget,
  type HostMessage,
  type PreviewScope
} from './protocol';
import { shouldProbeHostPreview } from './sessionPreview';
import { FrameCanvas } from './canvas';
import { ElementPicker } from './picker';

type Bounds = Omit<CardBounds, 'sessionId'>;
const HEARTBEAT_MS = 2000;

export interface ScreencastState {
  status: PreviewStatus;
  mode: PreviewTarget['mode'];
  cardSupported: boolean;
  cards: CardBounds[];
  candidates: CardBounds[];
  size: Bounds;
  element?: Bounds;
  frameReady: boolean;
}

export function initialScreencastState(): ScreencastState {
  return {
    status: 'connecting',
    mode: 'host',
    cardSupported: false,
    cards: [],
    candidates: [],
    size: { x: 0, y: 0, width: 1, height: 1 },
    frameReady: false
  };
}

interface Lease {
  clientId: number;
  token: string;
  unsubscribe?: () => void;
  heartbeat: ReturnType<typeof setInterval>;
  streamId?: number;
  started: boolean;
  waiting?: { requestId: number; x: number; y: number };
}

class Controller {
  private state = initialScreencastState();
  private target: ScreencastTarget = { clientId: 0 };
  private capture: PreviewTarget = { mode: 'host', selectedSession: 0 };
  private regionSupported = false;
  private readonly surface: FrameCanvas;
  private readonly picker: ElementPicker;
  private lease?: Lease;
  private disposed = false;
  // A busy host confirms the channel but only 'started' advertises capture modes.
  private support: 'unknown' | 'reachable' | 'ready' | 'unsupported' = 'unknown';
  private probe?: ReturnType<typeof setTimeout>;
  private windowKey?: string;
  private visibleKey?: string;
  private geometry?: string;
  private readonly options: ScreencastOptions;

  constructor(options: ScreencastOptions) {
    this.options = options;

    this.surface = new FrameCanvas(options.canvas);
    this.picker = new ElementPicker(
      options,
      (requestId, point) => {
        const { lease } = this;
        if (!lease) {
          return;
        }
        if (lease.streamId === undefined) {
          lease.waiting = { requestId, ...point };
        } else {
          this.send(lease, 'inspect', { ...this.capture, streamId: lease.streamId, requestId, ...point });
        }
      },
      (element, missed) => this.update(missed ? { element, status: 'noElement' } : { element })
    );
    document.addEventListener('visibilitychange', this.visibility);
  }

  start(target: ScreencastTarget) {
    if (this.disposed) {
      return;
    }
    const old = this.target;
    const changed = old.clientId !== target.clientId || old.sdkVersion !== target.sdkVersion;
    if (changed) {
      this.release();
      if (old.clientId) {
        this.clearVisibility();
      }
      this.support = shouldProbeHostPreview(target.sdkVersion) ? 'unknown' : 'unsupported';
      this.regionSupported = false;
      this.state = initialScreencastState();
      this.surface.clear();
      this.capture = { mode: 'host', selectedSession: 0 };
    }
    this.target = { ...target };
    if (
      changed ||
      old.selected !== target.selected ||
      old.scope !== target.scope ||
      old.inspectMode !== target.inspectMode ||
      old.paused !== target.paused ||
      old.suspended !== target.suspended
    ) {
      this.picker.reset();
      this.update({ element: undefined, candidates: [] });
    }
    if (old.quality !== target.quality) {
      this.surface.redraw(target.quality ?? 'high');
    }
    if (!old.suspended && target.suspended && !changed) {
      this.clearVisibility();
    }
    this.sync();
  }

  selectSession(selected: number) {
    this.configure({ selected });
  }
  setScope(scope: PreviewScope) {
    this.configure({ scope, includeHost: false, paused: false });
  }
  setQuality(quality: PreviewQuality) {
    this.configure({ quality });
  }
  pause() {
    this.configure({ paused: true });
  }
  resume() {
    this.configure({ paused: false });
  }
  clearCandidates() {
    this.update({ candidates: [] });
  }
  leave() {
    this.picker.leave();
  }

  // Coordinates are relative to the displayed canvas. The host controls CSS cropping.
  point(clientX: number, clientY: number, hover = false) {
    if (this.disposed || !this.state.frameReady || this.target.suspended || document.hidden) {
      return [];
    }
    const rect = this.options.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) {
      return [];
    }
    return this.pointInFrame((clientX - rect.left) / rect.width, (clientY - rect.top) / rect.height, hover);
  }

  // A consumer may paint the backing canvas in another document.
  pointInFrame(relativeX: number, relativeY: number, hover = false) {
    if (this.disposed || !this.state.frameReady || this.target.suspended || document.hidden) return [];
    const { size, cards, mode } = this.state;
    const x = size.x + relativeX * size.width;
    const y = size.y + relativeY * size.height;
    const { clientId, scope, selected, inspectMode } = this.target;
    const hits = hitCards(cards, x, y).filter(
      (c) => (scope !== 'single' || c.sessionId === selected) && this.options.isSelectable?.(c.sessionId) !== false
    );
    if (inspectMode) {
      if (mode !== 'card' && !hits.length) {
        this.picker.leave();
      } else {
        this.picker.pick({ clientId, selected, point: { x, y }, cards: hits, isolated: mode === 'card' }, hover);
      }
    } else if (scope !== 'single' && !hover) {
      this.update({ candidates: hits });
      if (hits.length === 1) {
        this.options.onSelect?.(hits[0].sessionId);
      }
    }
    return hits;
  }

  dispose() {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    document.removeEventListener('visibilitychange', this.visibility);
    this.release();
    this.picker.reset();
    this.surface.clear();
    if (this.target.clientId && !this.target.suspended) {
      this.clearVisibility();
    }
  }

  private readonly visibility = () => this.sync();

  private update(change: Partial<ScreencastState>) {
    if (this.disposed) {
      return;
    }
    this.state = { ...this.state, ...change };
    this.options.onChange(this.state);
  }

  private resetFrame(status: PreviewStatus) {
    this.surface.clear();
    this.picker.reset();
    this.geometry = undefined;
    this.update({ status, frameReady: false, cards: [], candidates: [], element: undefined });
  }

  private configure(change: Partial<ScreencastTarget>) {
    this.start({ ...this.target, ...change });
  }

  private desired(): PreviewTarget {
    const { scope, selected, includeHost } = this.target;
    if (scope === 'single' && selected !== undefined) {
      if (!includeHost && this.state.cardSupported) {
        return { mode: 'card', selectedSession: selected };
      }
      if (this.regionSupported) {
        return { mode: 'region', selectedSession: selected };
      }
    }
    return { mode: 'host', selectedSession: 0 };
  }

  private sync() {
    const { clientId, suspended, paused, inspectMode } = this.target;
    const next = this.desired();
    const changed = next.mode !== this.capture.mode || next.selectedSession !== this.capture.selectedSession;
    if (changed) {
      this.capture = next;
      this.picker.reset();
      this.state = { ...this.state, mode: next.mode };
      this.resetFrame('waitingForFrame');
    }
    const frozen = paused && inspectMode && next.mode === 'card';
    if (!clientId || suspended || document.hidden || (paused && !frozen)) {
      this.release();
      return;
    }
    const needsLegacyCard =
      this.options.singleFallback === 'legacy' && this.support === 'ready' &&
      this.target.scope === 'single' && this.target.selected !== undefined && next.mode === 'host';
    if (this.support === 'unsupported' || needsLegacyCard) {
      this.fallback();
      return;
    }
    if (!this.lease) {
      this.open(clientId);
    } else if (changed) {
      this.lease.started = false;
      this.lease.waiting = undefined;
      this.send(this.lease, 'start', this.capture);
    }
    this.checkSupport();
  }

  private fallback() {
    this.release();
    if (this.state.status !== 'unsupported') {
      this.resetFrame('unsupported');
      this.options.onUnavailable?.(this.target.clientId);
    }
  }

  private checkSupport() {
    if (this.support !== 'unknown' || this.target.hasLynxSession === false || this.target.paused || !this.lease) {
      clearTimeout(this.probe);
      this.probe = undefined;
    } else if (!this.probe) {
      this.probe = setTimeout(() => {
        this.probe = undefined;
        if (!this.lease || document.hidden || this.support !== 'unknown') {
          return;
        }
        this.support = 'unsupported';
        this.fallback();
      }, this.options.probeTimeoutMs ?? HEARTBEAT_MS + 1000);
    }
  }

  private open(clientId: number) {
    const lease: Lease = {
      clientId,
      token: globalThis.crypto?.randomUUID?.() ?? `preview-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      started: false,
      heartbeat: setInterval(() => this.send(lease, 'start', this.capture), HEARTBEAT_MS)
    };
    this.lease = lease;
    lease.unsubscribe = this.options.transport.subscribe(({ data }) => this.receive(lease, data));
    if (!this.target.paused) {
      this.resetFrame('connecting');
    }
    this.send(lease, 'start', this.capture);
  }

  private send(lease: Lease, method: string, extra: Record<string, unknown> = {}) {
    void this.options.transport
      .send({
        type: CHANNEL,
        clientId: lease.clientId,
        sessionId: -1,
        params: { method, token: lease.token, ...extra }
      })
      .catch(() => {
        if (lease === this.lease) {
          this.update({ status: 'disconnected' });
        }
      });
  }

  private release() {
    const { lease } = this;
    if (!lease) {
      return;
    }
    this.lease = undefined;
    this.surface.cancel();
    this.picker.reset();
    clearTimeout(this.probe);
    this.probe = undefined;
    clearInterval(lease.heartbeat);
    lease.unsubscribe?.();
    this.send(lease, 'stop');
  }

  private clearVisibility() {
    this.windowKey = undefined;
    this.visibleKey = undefined;
    this.options.onWindowCardsChange?.(this.target.clientId, undefined);
    this.options.onVisibleSessions?.(this.target.clientId, []);
  }

  private report(cards?: CardBounds[]) {
    const { clientId, scope, selected } = this.target;
    const key = cards && JSON.stringify(cards);
    if (this.windowKey !== key) {
      this.windowKey = key;
      this.options.onWindowCardsChange?.(clientId, cards);
    }
    const ids = new Set(cards?.map((c) => c.sessionId));
    if (scope === 'single' && selected !== undefined) {
      ids.add(selected);
    }
    const ordered = [...ids].sort((a, b) => a - b);
    if (this.visibleKey !== ordered.join(',')) {
      this.visibleKey = ordered.join(',');
      this.options.onVisibleSessions?.(clientId, ordered);
    }
  }

  private receive(lease: Lease, data: unknown) {
    if (lease !== this.lease || document.hidden) {
      return;
    }
    const msg = readHostMessage(data, lease.clientId, lease.token);
    if (!msg) {
      return;
    }
    const { mode, selectedSession } = this.capture;
    if (
      msg.event !== 'busy' &&
      ((msg.mode ?? 'host') !== mode || (mode !== 'host' && msg.selectedSession !== selectedSession))
    ) {
      return;
    }
    if (this.support === 'unknown' && ['started', 'busy', 'cards', 'frame'].includes(msg.event)) {
      this.support = 'reachable';
      this.checkSupport();
    }
    if (msg.event === 'started') {
      this.started(lease, msg);
      return;
    }
    if (msg.event === 'busy') {
      this.update({ status: 'busy' });
      return;
    }
    if (lease.streamId !== msg.streamId || (lease.streamId !== undefined && !lease.started)) {
      return;
    }
    if (msg.event === 'inspected') {
      if (this.target.inspectMode) {
        this.picker.inspected(msg);
      }
      return;
    }
    if (this.target.paused) {
      return;
    }
    if (msg.event === 'cards') {
      this.report(!msg.available && mode === 'host' ? undefined : msg.cards);
      if (!msg.available) {
        const missing: Record<PreviewTarget['mode'], PreviewStatus> = {
          host: 'noWindow',
          region: 'offscreen',
          card: 'noCard'
        };
        this.resetFrame(missing[mode]);
      } else {
        this.update({ status: mode === 'card' ? 'waitingForCard' : 'waitingForWindow' });
      }
    } else if (msg.event === 'frame') {
      this.frame(lease, msg);
    }
  }

  private started(lease: Lease, msg: HostMessage) {
    if (msg.streamId !== undefined && lease.streamId !== undefined && msg.streamId < lease.streamId) {
      return;
    }
    const renewed = lease.started && msg.streamId === lease.streamId;
    lease.streamId = msg.streamId;
    lease.started = true;
    this.support = 'ready';
    const supported = msg.cardPreview === true;
    this.regionSupported = msg.regionPreview === true;
    if (supported !== this.state.cardSupported) {
      this.update({ cardSupported: supported });
    }
    this.options.onCardCapability?.(supported);
    if (!this.target.paused && !renewed) {
      this.resetFrame('waitingForFrame');
    }
    this.sync();
    if (lease !== this.lease || !lease.started) {
      return;
    }
    const { waiting } = lease;
    lease.waiting = undefined;
    if (waiting && this.picker.isCurrent(waiting.requestId)) {
      this.send(lease, 'inspect', { ...this.capture, ...waiting, streamId: lease.streamId });
    }
  }

  private frame(lease: Lease, msg: HostMessage) {
    const ack = (applied: boolean) =>
      this.send(lease, 'ack', { streamId: msg.streamId, frameId: msg.frameId, applied });
    if (!(msg.width > 0 && msg.height > 0 && msg.data)) {
      ack(false);
      return;
    }
    this.surface.decode(
      msg.data,
      () => this.target.quality ?? 'high',
      (applied) => {
        if (!applied) {
          this.update({ status: 'decodeError' });
          ack(false);
          return;
        }
        const cards = msg.cards ?? [];
        const geometry = JSON.stringify(cards);
        const candidates = this.geometry === geometry ? this.state.candidates : [];
        this.geometry = geometry;
        this.update({
          cards,
          candidates,
          frameReady: true,
          size: { x: msg.origin?.x ?? 0, y: msg.origin?.y ?? 0, width: msg.width, height: msg.height },
          status: this.capture.mode === 'card' ? 'liveCard' : 'liveWindow'
        });
        ack(true);
        this.report(msg.cards);
      }
    );
  }
}

export function createScreencast(options: ScreencastOptions) {
  return new Controller(options);
}
export type Screencast = ReturnType<typeof createScreencast>;
