import 'server-only';

/**
 * Second step at sign-in (authenticator app or passkey). Off by the owner's choice (2026-12-27):
 * a password or an emailed code is enough. Set TWO_FACTOR_LOGIN=on to require it again for
 * owners and admins. The platform admin area (/admin) always
 * needs a second factor, so it cannot be opened while this is off.
 */
export const twoFactorOn = () => process.env.TWO_FACTOR_LOGIN === 'on';
