// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

// The 4.5 release line predates host screencast. CI builds can include backports,
// and development clients can report placeholder versions. Probe those at runtime.
export function shouldProbeHostPreview(sdkVersion?: string): boolean {
  const version = sdkVersion?.trim().replace(/^v/, '');
  if (!version || !/^\d+\.\d+\.\d+$/.test(version) || version === '0.0.1' || version === '1.4.0') {
    return true;
  }
  const [major, minor] = version.split('.').map(Number);
  return major > 4 || (major === 4 && minor >= 6);
}

// Card previews arrive as events rather than request responses. Bound retries
// so repeated tooltip visibility changes cannot queue duplicate native captures.
export class SessionPreviewRequests {
  private requested = new Map<string, number>();

  request(clientId: number, sessionId: number, send: () => Promise<unknown>): void {
    const key = `${clientId}:${sessionId}`;
    const now = Date.now();
    const previous = this.requested.get(key);
    if (previous !== undefined && now - previous < 5000) {
      return;
    }
    this.requested.set(key, now);
    void send().catch(() => {
      if (this.requested.get(key) === now) {
        this.requested.delete(key);
      }
    });
  }

  clear(): void {
    this.requested.clear();
  }
}
