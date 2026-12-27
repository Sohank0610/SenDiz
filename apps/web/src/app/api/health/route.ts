export const dynamic = 'force-dynamic';

let images: boolean | undefined;
/** Can this server process photo uploads? Makes a 1x1 JPEG, once per instance. */
async function imagesWork(): Promise<boolean> {
  try {
    const { default: sharp } = await import('sharp');
    return (await sharp({ create: { width: 1, height: 1, channels: 3, background: '#fff' } }).jpeg().toBuffer()).length > 0;
  } catch (e) {
    console.error('image processing is not available', (e as Error).message);
    return false;
  }
}

/** Liveness probe for Docker/Coolify and Better Stack. No secrets, no DB details. */
export async function GET() {
  images ??= await imagesWork();
  return Response.json({ ok: true, service: 'web', images, time: new Date().toISOString() });
}
