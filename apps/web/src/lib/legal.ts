import { siteUrl } from './seo';

/** Contact values for the legal and security pages. Read at request time from env; never invented. */
export const LEGAL_LAST_UPDATED = '21 December 2026';

function clean(v: string | undefined): string | null {
  const t = v?.trim();
  return t ? t : null;
}

export function grievanceOfficer(): { name: string | null; email: string | null } {
  return { name: clean(process.env.GRIEVANCE_OFFICER_NAME), email: clean(process.env.GRIEVANCE_OFFICER_EMAIL) };
}

export function securityContactEmail(): string | null {
  return clean(process.env.SECURITY_CONTACT_EMAIL);
}

/** Where privacy requests go: the grievance officer if set, otherwise null (pages then point to in-app settings). */
export function privacyContactEmail(): string | null {
  return grievanceOfficer().email;
}

export function legalUrl(path: string): string {
  return `${siteUrl()}${path.startsWith('/') ? path : `/${path}`}`;
}

/** RFC 9116 security.txt body. `now` is injectable for tests. */
export function securityTxt(now: Date = new Date()): string {
  const email = securityContactEmail();
  const expires = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);
  expires.setUTCMilliseconds(0);
  const lines = [
    `Contact: ${email ? `mailto:${email}` : legalUrl('/security')}`,
    `Expires: ${expires.toISOString().replace('.000Z', 'Z')}`,
    'Preferred-Languages: en, hi',
    `Canonical: ${legalUrl('/.well-known/security.txt')}`,
    `Policy: ${legalUrl('/security')}`,
  ];
  return `${lines.join('\n')}\n`;
}
