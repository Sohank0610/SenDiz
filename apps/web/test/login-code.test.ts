import { beforeEach, describe, expect, it, vi } from 'vitest';

const generateLink = vi.fn();
const updateUserById = vi.fn();
const sendEmail = vi.fn();
vi.mock('../src/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ auth: { admin: { generateLink, updateUserById } } }) }));
vi.mock('../src/lib/email', () => ({ sendEmail }));
const { sendLoginCode } = await import('../src/lib/login-code');

beforeEach(() => {
  generateLink.mockReset().mockResolvedValue({ data: { user: { id: 'u1' }, properties: { email_otp: '12345678' } }, error: null });
  updateUserById.mockReset().mockResolvedValue({ data: {}, error: null });
  sendEmail.mockReset().mockResolvedValue(undefined);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('sendLoginCode', () => {
  it('emails the code itself, with no link', async () => {
    expect(await sendLoginCode({ type: 'magiclink', email: 'a@example.test' })).toEqual({ userId: 'u1', failed: null });
    const mail = sendEmail.mock.calls[0]![0];
    expect(mail.to).toBe('a@example.test');
    expect(mail.text).toContain('12345678');
    expect(mail.html).not.toContain('href');
  });
  it('stays silent when the account already exists (no enumeration)', async () => {
    generateLink.mockResolvedValue({ data: { user: null, properties: null }, error: { status: 422, code: 'email_exists' } });
    const r = await sendLoginCode({ type: 'signup', email: 'a@example.test', password: 'long password', fullName: 'A' });
    expect(r).toEqual({ userId: null, failed: null });
    expect(sendEmail).not.toHaveBeenCalled();
  });
  it('replaces an earlier password on an unconfirmed account before issuing the code', async () => {
    await sendLoginCode({ type: 'signup', email: 'a@example.test', password: 'owner password', fullName: 'A' });
    expect(updateUserById).toHaveBeenCalledWith('u1', { password: 'owner password' });
    expect(updateUserById.mock.invocationCallOrder[0]!).toBeLessThan(generateLink.mock.invocationCallOrder[1]!);
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });
  it('reports a failed email instead of claiming it was sent', async () => {
    sendEmail.mockRejectedValue(new Error('Resend error 403'));
    expect((await sendLoginCode({ type: 'magiclink', email: 'a@example.test' })).failed?.status).toBe(502);
  });
});
