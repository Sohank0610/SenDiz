import { PLATFORMS, type PlatformId } from '../platforms';
import { isVideo } from './magic';

/**
 * Per-platform media rules checked at schedule time and again 10 minutes before publishing.
 * Values follow each platform's published API limits; keep them in sync with their docs.
 */
interface MediaSpec {
  imageMimes: string[];
  imageMaxBytes: number;
  maxImages: number;
  videoMimes: string[];
  videoMaxBytes: number;
  videoMinMs?: number;
  videoMaxMs?: number;
  maxVideos: number;
  /** Aspect ratio range (width / height). */
  imageAspect?: [number, number];
  maxPixels?: number;
  mixImagesAndVideo: boolean;
  label: { video: string };
}

const MB = 1024 * 1024;

export const MEDIA_SPECS: Partial<Record<PlatformId, MediaSpec>> = {
  x: { imageMimes: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'], imageMaxBytes: 5 * MB, maxImages: 4, videoMimes: ['video/mp4', 'video/quicktime'], videoMaxBytes: 512 * MB, videoMinMs: 500, videoMaxMs: 140_000, maxVideos: 1, mixImagesAndVideo: false, label: { video: 'video' } },
  linkedin: { imageMimes: ['image/jpeg', 'image/png', 'image/gif'], imageMaxBytes: 8 * MB, maxImages: 1, videoMimes: [], videoMaxBytes: 0, maxVideos: 0, maxPixels: 36_152_320, mixImagesAndVideo: false, label: { video: 'video' } },
  bluesky: { imageMimes: ['image/jpeg', 'image/png', 'image/webp'], imageMaxBytes: 1_000_000, maxImages: 4, videoMimes: [], videoMaxBytes: 0, maxVideos: 0, mixImagesAndVideo: false, label: { video: 'video' } },
  mastodon: { imageMimes: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'], imageMaxBytes: 16 * MB, maxImages: 4, videoMimes: ['video/mp4', 'video/quicktime', 'video/webm'], videoMaxBytes: 99 * MB, maxVideos: 1, mixImagesAndVideo: false, label: { video: 'video' } },
  telegram: { imageMimes: ['image/jpeg', 'image/png', 'image/webp'], imageMaxBytes: 10 * MB, maxImages: 10, videoMimes: ['video/mp4'], videoMaxBytes: 50 * MB, maxVideos: 10, mixImagesAndVideo: true, label: { video: 'video' } },
  discord: { imageMimes: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'], imageMaxBytes: 10 * MB, maxImages: 10, videoMimes: ['video/mp4', 'video/quicktime', 'video/webm'], videoMaxBytes: 10 * MB, maxVideos: 10, mixImagesAndVideo: true, label: { video: 'video' } },
  instagram: { imageMimes: ['image/jpeg'], imageMaxBytes: 8 * MB, maxImages: 10, videoMimes: ['video/mp4', 'video/quicktime'], videoMaxBytes: 300 * MB, videoMinMs: 3_000, videoMaxMs: 900_000, maxVideos: 1, imageAspect: [0.8, 1.91], mixImagesAndVideo: false, label: { video: 'Reel' } },
};

export interface MediaIssue {
  code: string;
  message: string;
  mediaId?: string;
}

interface MediaLike {
  id: string;
  mime: string;
  bytes: number;
  width?: number | null;
  height?: number | null;
  durationMs?: number | null;
  scanStatus?: 'pending' | 'clean' | 'infected';
}

const mb = (n: number) => `${(n / MB).toFixed(n < 10 * MB ? 1 : 0)} MB`;
const secs = (ms: number) => (ms >= 60_000 ? `${Math.round(ms / 60_000)} min` : `${Math.round(ms / 1000)} s`);

export function validateMedia(platform: PlatformId, items: MediaLike[]): MediaIssue[] {
  const name = PLATFORMS[platform].name;
  const spec = MEDIA_SPECS[platform];
  const issues: MediaIssue[] = [];
  if (items.length === 0) return issues;
  if (!spec) return [{ code: 'MEDIA_UNSUPPORTED', message: `Media posting to ${name} is not available yet.` }];

  for (const m of items) {
    if (m.scanStatus === 'infected') issues.push({ code: 'MEDIA_INFECTED', mediaId: m.id, message: 'A file failed the virus scan and was blocked. Remove it.' });
    else if (m.scanStatus === 'pending') issues.push({ code: 'MEDIA_PENDING', mediaId: m.id, message: 'A file is still being checked. Try again in a minute.' });
  }
  const images = items.filter((m) => !isVideo(m.mime));
  const videos = items.filter((m) => isVideo(m.mime));
  if (!spec.mixImagesAndVideo && images.length && videos.length) issues.push({ code: 'MEDIA_MIXED', message: `${name} can't mix photos and videos in one post. Keep one kind.` });
  if (images.length > spec.maxImages) issues.push({ code: 'TOO_MANY_IMAGES', message: `${name} allows ${spec.maxImages} image${spec.maxImages === 1 ? '' : 's'} per post; you attached ${images.length}.` });
  if (videos.length > spec.maxVideos) {
    issues.push({ code: spec.maxVideos === 0 ? 'VIDEO_UNSUPPORTED' : 'TOO_MANY_VIDEOS', message: spec.maxVideos === 0 ? `Video posts to ${name} aren't supported yet. Post an image or text instead.` : `${name} allows ${spec.maxVideos} video per post.` });
  }

  for (const m of images) {
    if (!spec.imageMimes.includes(m.mime)) issues.push({ code: 'IMAGE_FORMAT', mediaId: m.id, message: `${name} accepts ${spec.imageMimes.map((t) => t.split('/')[1]!.toUpperCase()).join(', ')} images. Convert this ${m.mime.split('/')[1]!.toUpperCase()} file.` });
    if (m.bytes > spec.imageMaxBytes) issues.push({ code: 'IMAGE_TOO_LARGE', mediaId: m.id, message: `This image is ${mb(m.bytes)}; ${name} allows up to ${mb(spec.imageMaxBytes)}. Compress or resize it (e.g. 2048 px wide, JPEG quality 85) and upload again.` });
    if (spec.maxPixels && m.width && m.height && m.width * m.height > spec.maxPixels) issues.push({ code: 'IMAGE_TOO_MANY_PIXELS', mediaId: m.id, message: `This image is ${m.width}×${m.height}; ${name} allows at most ${spec.maxPixels.toLocaleString('en')} pixels. Resize it.` });
    if (spec.imageAspect && m.width && m.height) {
      const r = m.width / m.height;
      if (r < spec.imageAspect[0] || r > spec.imageAspect[1]) issues.push({ code: 'IMAGE_ASPECT', mediaId: m.id, message: `${name} needs an aspect ratio between 4:5 and 1.91:1; this image is ${r.toFixed(2)}:1. Crop it.` });
    }
  }
  for (const m of videos) {
    const label = spec.label.video;
    if (spec.videoMimes.length && !spec.videoMimes.includes(m.mime)) issues.push({ code: 'VIDEO_FORMAT', mediaId: m.id, message: `${name} accepts ${spec.videoMimes.map((t) => t.split('/')[1]!.toUpperCase()).join(', ')} videos. Export as MP4 (H.264).` });
    if (spec.videoMaxBytes && m.bytes > spec.videoMaxBytes) issues.push({ code: 'VIDEO_TOO_LARGE', mediaId: m.id, message: `This ${label} is ${mb(m.bytes)}; ${name} ${label}s must be ${mb(spec.videoMaxBytes)} or smaller. Compress it (1080p, H.264, ~8 Mbps) and upload again.` });
    if (spec.videoMaxMs && m.durationMs && m.durationMs > spec.videoMaxMs) issues.push({ code: 'VIDEO_TOO_LONG', mediaId: m.id, message: `This ${label} is ${secs(m.durationMs)}; ${name} allows up to ${secs(spec.videoMaxMs)}. Trim it.` });
    if (spec.videoMinMs && m.durationMs && m.durationMs < spec.videoMinMs) issues.push({ code: 'VIDEO_TOO_SHORT', mediaId: m.id, message: `This ${label} is ${secs(m.durationMs)}; ${name} needs at least ${secs(spec.videoMinMs)}.` });
  }
  return issues;
}
