import { describe, expect, it } from 'vitest';
import type { VideoAsset } from '../platform';
import { formatVideoAsset } from './tools';

// `list_videos`' output IS a contract with the guide's `video` topic:
// the guide tells the model the listing carries videoUrl / thumbnailUrl and
// the measured facts, and that a missing URL reads `null` and must never be
// pasted into a tag. These pin that the rendering keeps its side of it.

const ASSET: VideoAsset = {
  id: 'a1',
  kind: 'video',
  status: 'ready',
  originalFilename: 'hero.mp4',
  sourceSha: 'deadbeef',
  sizeBytes: 12_400_000,
  durationMs: 83_400,
  width: 1920,
  height: 1080,
  masterUrl: 'https://cdn.example/aaa/master.m3u8',
  posterUrl: 'https://cdn.example/aaa/poster.jpg',
  errorMessage: null,
  createdAt: 1,
  readyAt: 2
};

describe('formatVideoAsset', () => {
  it('names the URL fields the way the guide tells the model to reference them', () => {
    const out = formatVideoAsset(ASSET);
    expect(out).toContain('videoUrl:     https://cdn.example/aaa/master.m3u8');
    expect(out).toContain('thumbnailUrl: https://cdn.example/aaa/poster.jpg');
  });

  it('renders the measured facts the guide promises', () => {
    const out = formatVideoAsset(ASSET);
    expect(out).toContain('1:23'); // duration, quotable
    expect(out).toContain('83400 ms');
    expect(out).toContain('12400000 bytes');
    expect(out).toContain('1920×1080');
  });

  it('prints a literal null for a URL that does not exist yet', () => {
    const out = formatVideoAsset({
      ...ASSET,
      status: 'processing',
      masterUrl: null,
      posterUrl: null,
      durationMs: null,
      width: null,
      height: null
    });
    expect(out).toContain('videoUrl:     null');
    expect(out).toContain('thumbnailUrl: null');
    expect(out).not.toContain('—'); // the old decorative dash the guide had no rule for
    // Nothing is invented for facts the row does not carry.
    expect(out).not.toMatch(/duration|dimensions/);
  });
});
