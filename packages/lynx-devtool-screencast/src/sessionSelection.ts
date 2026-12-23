// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

// Session-list refreshes are not focus changes. Only a newly discovered latest
// session may override a valid manual selection when auto-focus is enabled.
export function shouldSelectLatestSession(
  available: number[],
  previous: Set<number>,
  selected: number | undefined,
  autoFocus: boolean,
  cardDebug: boolean
): boolean {
  return (
    selected === undefined ||
    !available.includes(selected) ||
    (autoFocus && !cardDebug && available.length > 0 && !previous.has(available[0]))
  );
}

// New pages often register several cards in one burst. Wait for the automatic
// destination to settle before starting another Inspector, but never postpone
// a continuously changing destination indefinitely.
export class AutomaticSessionSelection {
  private key?: string;
  private commit?: () => void;
  private quietTimer?: ReturnType<typeof setTimeout>;
  private deadlineTimer?: ReturnType<typeof setTimeout>;

  schedule(key: string, commit: () => void): void {
    this.commit = commit;
    if (this.key === key) {
      return;
    }
    this.key = key;
    clearTimeout(this.quietTimer);
    this.quietTimer = setTimeout(() => this.flush(), 500);
    if (this.deadlineTimer === undefined) {
      this.deadlineTimer = setTimeout(() => this.flush(), 1500);
    }
  }

  cancel(): void {
    clearTimeout(this.quietTimer);
    clearTimeout(this.deadlineTimer);
    this.quietTimer = undefined;
    this.deadlineTimer = undefined;
    this.key = undefined;
    this.commit = undefined;
  }

  private flush(): void {
    const { commit } = this;
    this.cancel();
    commit?.();
  }
}

// The session list can retain mounted cards after their page has gone offscreen.
export class HostSessionVisibility {
  private clientId?: number;
  private visible = new Set<number>();
  private followedSession?: number;

  observe(clientId: number, selected: number | undefined, visible: number[]): void {
    if (this.clientId !== clientId) {
      this.clear();
    }
    this.clientId = clientId;
    this.visible = new Set(visible);
    if (selected !== undefined && this.visible.has(selected)) {
      this.followedSession = selected;
    }
  }

  select(clientId: number, selected: number, automatic: boolean): void {
    if (this.clientId !== clientId) {
      this.clear();
    }
    this.clientId = clientId;
    this.followedSession = automatic || this.visible.has(selected) ? selected : undefined;
  }

  hasMovedOffscreen(clientId: number, selected: number | undefined): boolean {
    return (
      this.clientId === clientId &&
      selected !== undefined &&
      selected === this.followedSession &&
      !this.visible.has(selected)
    );
  }

  firstVisible(clientId: number, candidates: number[]): number | undefined {
    return this.clientId === clientId ? candidates.find((id) => this.visible.has(id)) : undefined;
  }

  clear(): void {
    this.clientId = undefined;
    this.visible.clear();
    this.followedSession = undefined;
  }
}
