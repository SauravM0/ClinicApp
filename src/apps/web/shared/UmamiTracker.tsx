'use client';

import { usePathname } from 'next/navigation';
import Script from 'next/script';
import { useEffect } from 'react';
import { isUmamiConfigured, sanitizeUmamiUrl } from '../../../packages/observability/umami';

declare global {
  interface Window {
    umami?: {
      track: (
        eventOrPayload?: string | Record<string, unknown>,
        data?: Record<string, string | number | boolean>,
      ) => void;
    };
  }
}

const SCRIPT_URL = process.env.NEXT_PUBLIC_UMAMI_SCRIPT_URL ?? '';
const WEBSITE_ID = process.env.NEXT_PUBLIC_UMAMI_WEBSITE_ID ?? '';

export function trackUmamiEvent(
  eventName: string,
  data?: Record<string, string | number | boolean>,
): void {
  if (typeof window === 'undefined' || !isUmamiConfigured(SCRIPT_URL, WEBSITE_ID)) return;
  window.umami?.track(eventName, data);
}

export function UmamiTracker() {
  const pathname = usePathname();
  const enabled = isUmamiConfigured(SCRIPT_URL, WEBSITE_ID);

  useEffect(() => {
    if (!enabled || !window.umami) return;
    window.umami.track({
      url: sanitizeUmamiUrl(pathname ?? '/'),
    });
  }, [enabled, pathname]);

  if (!enabled) return null;

  return (
    <Script
      src={SCRIPT_URL}
      data-website-id={WEBSITE_ID}
      data-auto-track="false"
      strategy="afterInteractive"
    />
  );
}
