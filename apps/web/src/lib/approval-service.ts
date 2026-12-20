import 'server-only';
import { metaWhatsApp, type DeliveryDeps } from '@sendiz/db';
import { mediaAssets } from '@sendiz/db/schema';
import { and, eq } from '@sendiz/db/orm';
import { db } from './db';
import { objectStore } from './platform-env';

export function appUrl(): string {
  return (process.env.APP_URL ?? 'http://localhost:3000').replace(/\/$/, '');
}

/** Delivery dependencies: Resend email, Meta WhatsApp (when configured), presigned image URLs. */
export function deliveryDeps(): DeliveryDeps {
  return {
    appUrl: appUrl(),
    wa: metaWhatsApp(),
    waCostMicros: Number(process.env.WHATSAPP_UTILITY_RATE_MICROS ?? 0) || 0,
    imageUrl: async (mediaId) => {
      const [m] = await db().select({ key: mediaAssets.r2Key, mime: mediaAssets.mime, scan: mediaAssets.scanStatus }).from(mediaAssets).where(and(eq(mediaAssets.id, mediaId), eq(mediaAssets.scanStatus, 'clean')));
      if (!m || !m.mime.startsWith('image/')) return null;
      // WhatsApp fetches the header image when the message is sent; 1 hour is plenty.
      return objectStore().presignGet(m.key, 3600).catch(() => null);
    },
  };
}
