'use client';
import { useEffect, useRef } from 'react';

declare global {
  interface Window {
    turnstile?: {
      render(el: HTMLElement, opts: { sitekey: string; callback: (t: string) => void; 'expired-callback': () => void; appearance?: string }): string;
      reset(id?: string): void;
      remove(id: string): void;
    };
  }
}

const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

/**
 * Cloudflare Turnstile widget. Renders nothing when no site key is configured (local dev).
 * Tokens are single use: change `attempt` after every submit to get a fresh one.
 */
export function Turnstile({ siteKey, nonce, onToken, attempt = 0 }: { attempt?: number; siteKey?: string; nonce?: string; onToken: (t: string | undefined) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!siteKey || !ref.current) return;
    let widgetId: string | undefined;
    const mount = () => {
      if (!window.turnstile || !ref.current) return;
      widgetId = window.turnstile.render(ref.current, {
        sitekey: siteKey,
        callback: (t) => onToken(t),
        'expired-callback': () => onToken(undefined),
        appearance: 'interaction-only',
      });
    };
    if (window.turnstile) mount();
    else {
      let s = document.querySelector<HTMLScriptElement>(`script[src="${SCRIPT_SRC}"]`);
      if (!s) {
        s = document.createElement('script');
        s.src = SCRIPT_SRC;
        s.async = true;
        if (nonce) s.nonce = nonce;
        document.head.appendChild(s);
      }
      s.addEventListener('load', mount, { once: true });
    }
    return () => {
      onToken(undefined);
      if (widgetId && window.turnstile) window.turnstile.remove(widgetId);
    };
  }, [siteKey, nonce, onToken, attempt]);
  if (!siteKey) return null;
  return <div ref={ref} className="min-h-[1px]" />;
}
