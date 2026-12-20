import { describe, expect, it } from 'vitest';
import { checkDeclaredUpload, checkUploadedBytes, sniff } from '../src/media/magic';
import { validateMedia } from '../src/media/specs';
import { applyUtm, countChars, splitIntoThread, validateText } from '../src/text';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const MB = 1024 * 1024;

describe('pre-flight media rules', () => {
  it('blocks an oversized Instagram Reel with a specific fix', () => {
    const issues = validateMedia('instagram', [{ id: 'v1', mime: 'video/mp4', bytes: 412 * MB, durationMs: 60_000, scanStatus: 'clean' }]);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ code: 'VIDEO_TOO_LARGE', mediaId: 'v1' });
    expect(issues[0]!.message).toMatch(/Reel is 412 MB; Instagram Reels must be 300 MB or smaller\. Compress it/);
  });

  it('blocks an over-limit image for X with a specific fix', () => {
    const [issue] = validateMedia('x', [{ id: 'i1', mime: 'image/png', bytes: 6.4 * MB, scanStatus: 'clean' }]);
    expect(issue).toMatchObject({ code: 'IMAGE_TOO_LARGE' });
    expect(issue!.message).toMatch(/6\.4 MB; X allows up to 5\.0 MB\. Compress or resize/);
  });

  it('blocks infected, pending, mixed and unsupported media', () => {
    expect(validateMedia('x', [{ id: 'a', mime: 'image/png', bytes: 1, scanStatus: 'infected' }])[0]!.code).toBe('MEDIA_INFECTED');
    expect(validateMedia('bluesky', [{ id: 'a', mime: 'video/mp4', bytes: 1, scanStatus: 'clean' }])[0]!.code).toBe('VIDEO_UNSUPPORTED');
    expect(validateMedia('x', [{ id: 'a', mime: 'image/png', bytes: 1 }, { id: 'b', mime: 'video/mp4', bytes: 1 }]).map((i) => i.code)).toContain('MEDIA_MIXED');
  });
});

describe('upload checks (magic bytes, size caps)', () => {
  it('sniffs real content', () => {
    expect(sniff(PNG)).toBe('image/png');
    expect(sniff(new TextEncoder().encode('<?php system($_GET[1]); ?>'))).toBeNull();
  });
  it('rejects wrong magic bytes and oversized files', () => {
    const fake = new TextEncoder().encode('MZ\x90\x00 this is an exe ...');
    expect(checkUploadedBytes('image/png', fake, fake.length)).toMatchObject({ ok: false, code: 'UNKNOWN_CONTENT' });
    const gif = new TextEncoder().encode('GIF89a......');
    expect(checkUploadedBytes('image/png', gif, gif.length)).toMatchObject({ ok: false, code: 'MAGIC_MISMATCH' });
    expect(checkDeclaredUpload('a.png', 'image/png', 21 * MB)).toMatchObject({ ok: false, code: 'TOO_LARGE' });
    expect(checkDeclaredUpload('a.mp4', 'video/mp4', 1025 * MB)).toMatchObject({ ok: false, code: 'TOO_LARGE' });
    expect(checkDeclaredUpload('a.svg', 'image/svg+xml', 10)).toMatchObject({ ok: false, code: 'TYPE_NOT_ALLOWED' });
    expect(checkDeclaredUpload('a.php', 'image/png', 10)).toMatchObject({ ok: false, code: 'EXTENSION_MISMATCH' });
  });
});

describe('text limits', () => {
  it('counts URLs as 23 on X and graphemes on Bluesky', () => {
    expect(countChars('x', `hi https://example.com/${'a'.repeat(100)}`)).toBe(3 + 23);
    expect(countChars('bluesky', '👨‍👩‍👧 hi')).toBe(4); // the family emoji is one grapheme
  });
  it('flags over-limit parts with the exact overflow and splits threads', () => {
    const long = 'word '.repeat(80).trim();
    expect(validateText('x', [long])[0]!.message).toMatch(/399 characters; X allows 280\. Shorten it by 119 or split it into a thread/);
    const parts = splitIntoThread('x', long);
    expect(parts.length).toBe(2);
    expect(parts.every((p) => countChars('x', p) <= 280)).toBe(true);
    expect(validateText('linkedin', ['a', 'b'])[0]!.code).toBe('THREAD_UNSUPPORTED');
    expect(validateText('x', Array.from({ length: 26 }, () => 'x'))[0]!.code).toBe('THREAD_TOO_LONG');
  });
  it('applies UTM tags to links', () => {
    expect(applyUtm('see https://shop.in/p?id=1', { source: 'x', campaign: 'diwali' })).toBe('see https://shop.in/p?id=1&utm_source=x&utm_medium=social&utm_campaign=diwali');
  });
});
