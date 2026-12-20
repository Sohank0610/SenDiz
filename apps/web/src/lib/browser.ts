'use client';
import { useSyncExternalStore } from 'react';

const noopSubscribe = () => () => {};

/** Read a browser-only value without hydration mismatches or setState-in-effect. */
export function useBrowserValue<T>(read: () => T, serverValue: T): T {
  return useSyncExternalStore(noopSubscribe, read, () => serverValue);
}

export const useBrowserTimeZone = () =>
  useBrowserValue(() => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', 'UTC');

export const useBrowserRegion = () =>
  useBrowserValue(() => new Intl.Locale(navigator.language).maximize().region ?? null, null);
