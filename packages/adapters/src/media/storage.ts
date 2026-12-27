/** Object storage for media: Cloudflare R2 (S3 API) in production, memory for tests/dev. */
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

export interface ObjectStore {
  /** Presigned PUT the browser uploads to directly. Size and type are bound into the signature. */
  presignPut(key: string, mime: string, bytes: number, ttlSec?: number): Promise<{ url: string; headers: Record<string, string> }>;
  /** Short-lived read URL (spec B9: signed URLs <= 15 minutes). */
  presignGet(key: string, ttlSec?: number): Promise<string>;
  get(key: string): Promise<Uint8Array<ArrayBuffer>>;
  /** Part of an object, without downloading the rest. */
  getRange(key: string, from: number, length: number): Promise<Uint8Array<ArrayBuffer>>;
  head(key: string): Promise<{ bytes: number } | null>;
  put(key: string, body: Uint8Array, mime: string): Promise<void>;
  delete(key: string): Promise<void>;
}

const MAX_SIGNED_TTL = 15 * 60;

export class R2Store implements ObjectStore {
  private s3: S3Client;
  constructor(private bucket: string, accountId: string, accessKeyId: string, secretAccessKey: string) {
    this.s3 = new S3Client({
      region: 'auto',
      endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId, secretAccessKey },
      // Bucket in the path, not the hostname: the web app's CSP allows exactly this host.
      forcePathStyle: true,
      // Presigned PUTs are signed before the file is known; a checksum here would be of an empty body.
      requestChecksumCalculation: 'WHEN_REQUIRED',
    });
  }
  static fromEnv(env = process.env): R2Store {
    const { R2_BUCKET, R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY } = env;
    if (!R2_BUCKET || !R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY) throw new Error('R2_* environment variables are not set');
    return new R2Store(R2_BUCKET, R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY);
  }
  async presignPut(key: string, mime: string, bytes: number, ttlSec = 600) {
    const cmd = new PutObjectCommand({ Bucket: this.bucket, Key: key, ContentType: mime, ContentLength: bytes });
    const url = await getSignedUrl(this.s3, cmd, { expiresIn: Math.min(ttlSec, MAX_SIGNED_TTL), signableHeaders: new Set(['content-type', 'content-length']) });
    return { url, headers: { 'Content-Type': mime } };
  }
  async presignGet(key: string, ttlSec = 600) {
    return getSignedUrl(this.s3, new GetObjectCommand({ Bucket: this.bucket, Key: key }), { expiresIn: Math.min(ttlSec, MAX_SIGNED_TTL) });
  }
  async get(key: string) {
    const r = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    return new Uint8Array(await r.Body!.transformToByteArray());
  }
  async getRange(key: string, from: number, length: number) {
    const r = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key, Range: `bytes=${from}-${from + length - 1}` }));
    return new Uint8Array(await r.Body!.transformToByteArray());
  }
  async head(key: string) {
    try {
      const r = await this.s3.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return { bytes: r.ContentLength ?? 0 };
    } catch {
      return null;
    }
  }
  async put(key: string, body: Uint8Array, mime: string) {
    await this.s3.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: mime }));
  }
  async delete(key: string) {
    await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}

/** Test/dev store. Never used when R2 is configured. */
export class MemoryStore implements ObjectStore {
  objects = new Map<string, { body: Uint8Array<ArrayBuffer>; mime: string }>();
  async presignPut(key: string, mime: string) {
    return { url: `memory://${key}`, headers: { 'Content-Type': mime } };
  }
  async presignGet(key: string) {
    return `memory://${key}`;
  }
  async get(key: string) {
    const o = this.objects.get(key);
    if (!o) throw new Error(`No object ${key}`);
    return o.body;
  }
  async getRange(key: string, from: number, length: number) {
    return (await this.get(key)).slice(from, from + length);
  }
  async head(key: string) {
    const o = this.objects.get(key);
    return o ? { bytes: o.body.byteLength } : null;
  }
  async put(key: string, body: Uint8Array, mime: string) {
    this.objects.set(key, { body: new Uint8Array(body), mime });
  }
  async delete(key: string) {
    this.objects.delete(key);
  }
}
