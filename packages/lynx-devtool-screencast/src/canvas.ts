// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

import type { PreviewQuality } from './protocol';

export class FrameCanvas {
  private pending?: HTMLImageElement;
  private last?: HTMLImageElement;

  private readonly canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
  }

  clear() {
    this.cancel();
    this.last = undefined;
  }

  cancel() {
    if (this.pending) {
      this.pending.onload = null;
      this.pending.onerror = null;
    }
    this.pending = undefined;
  }

  decode(data: string, quality: () => PreviewQuality, done: (applied: boolean) => void) {
    this.cancel();
    const image = new Image();
    this.pending = image;
    const finish = (decoded: boolean) => {
      if (this.pending !== image) {
        return;
      }
      this.cancel();
      const applied = decoded && this.draw(image, quality());
      if (applied) {
        this.last = image;
      }
      done(applied);
    };
    image.onerror = () => finish(false);
    image.onload = () => finish(true);
    image.src = `data:image/jpeg;base64,${data}`;
  }

  redraw(quality: PreviewQuality) {
    if (this.last) {
      this.draw(this.last, quality);
    }
  }

  private draw(image: HTMLImageElement, quality: PreviewQuality) {
    const { canvas } = this;
    const scale = quality === 'standard' ? Math.min(1, 360 / image.naturalWidth, 640 / image.naturalHeight) : 1;
    const context = canvas.getContext('2d');
    if (!context) {
      return false;
    }
    const width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = Math.max(1, Math.round(image.naturalHeight * scale));
    if (canvas.width !== width) {
      canvas.width = width;
    }
    if (canvas.height !== height) {
      canvas.height = height;
    }
    try {
      if (scale === 1) {
        context.drawImage(image, 0, 0);
      } else {
        context.drawImage(image, 0, 0, width, height);
      }
      return true;
    } catch {
      return false;
    }
  }
}
