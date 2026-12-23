// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

import type { ScreencastState } from './screencast';
import type { CardBounds } from './geometry';
export type PreviewScope = 'window' | 'single';
export type PreviewTarget = { mode: 'host' | 'card' | 'region'; selectedSession: number };
export type PreviewQuality = 'standard' | 'high';

export type PreviewStatus =
  | 'connecting'
  | 'unsupported'
  | 'waitingForFrame'
  | 'disconnected'
  | 'noElement'
  | 'busy'
  | 'offscreen'
  | 'noCard'
  | 'noWindow'
  | 'waitingForCard'
  | 'waitingForWindow'
  | 'liveCard'
  | 'liveWindow'
  | 'decodeError';

interface Request {
  clientId: number;
  sessionId: number;
  params: Record<string, unknown>;
}

interface InspectionResponse {
  result?: {
    result?: { value?: unknown };
    nodeId?: number;
    backendNodeId?: number;
    model?: { border?: number[] };
  };
}

export interface ScreencastTransport {
  send: (message: Request & { type: string; params: { method: string; token: string } }) => Promise<unknown>;
  request: (message: Request, timeoutMs: number) => Promise<InspectionResponse>;
  subscribe: (listener: (event: { data?: unknown }) => void) => () => void;
}

export interface ScreencastTarget {
  sdkVersion?: string;
  hasLynxSession?: boolean;
  clientId: number;
  selected?: number;
  inspectMode?: boolean;
  scope?: PreviewScope;
  suspended?: boolean;
  includeHost?: boolean;
  paused?: boolean;
  quality?: PreviewQuality;
}

export interface ScreencastOptions {
  transport: ScreencastTransport;
  canvas: HTMLCanvasElement;
  onChange: (state: ScreencastState) => void;
  onSelect?: (id: number) => void;
  onInspectNode?: (sessionId: number, nodeId: number) => void;
  isSelectable?: (sessionId: number) => boolean;
  probeTimeoutMs?: number;
  // Consumers without CSS cropping can use their own single-view capture.
  singleFallback?: 'crop' | 'legacy';
  onUnavailable?: (clientId: number) => void;
  onCardCapability?: (supported: boolean) => void;
  onWindowCardsChange?: (clientId: number, cards: CardBounds[] | undefined) => void;
  onVisibleSessions?: (clientId: number, sessionIds: number[]) => void;
}

export interface HostMessage {
  mode?: PreviewTarget['mode'];
  selectedSession?: number;
  cardPreview?: boolean;
  regionPreview?: boolean;
  origin?: { x: number; y: number };
  nodeId?: number;
  requestId?: number;
  bounds?: CardBounds;
  token: string;
  event: string;
  streamId?: number;
  cards?: CardBounds[];
  available?: boolean;
  frameId: number;
  width: number;
  height: number;
  data: string;
}

export const CHANNEL = 'LynxHostScreencast';

// The driver multiplexes all traffic on this subscription, including CDP events.
export function readHostMessage(payload: unknown, clientId: number, token: string): HostMessage | undefined {
  const envelope = payload as { type?: unknown; data?: { client_id?: unknown; message?: unknown } } | null;
  if (envelope?.type !== CHANNEL || envelope.data?.client_id !== clientId || !envelope.data.message) {
    return undefined;
  }
  try {
    const { message } = envelope.data;
    const msg: HostMessage = typeof message === 'string' ? JSON.parse(message) : (message as HostMessage);
    if (msg?.token === token && typeof msg.event === 'string') {
      return msg;
    }
  } catch {
    // Ignore malformed messages without interrupting the current stream.
  }
  return undefined;
}
