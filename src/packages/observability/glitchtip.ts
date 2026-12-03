export interface ParsedGlitchTipDsn {
  dsn: string;
  ingestUrl: string;
  publicKey: string;
}

export interface GlitchTipContext {
  service?: string;
  platform?: 'node' | 'javascript';
  environment?: string;
  requestId?: string;
  route?: string;
  method?: string;
}

const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;

export function parseGlitchTipDsn(raw: string | undefined): ParsedGlitchTipDsn | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    if (!url.username) return null;
    const projectId = url.pathname.replace(/^\/+|\/+$/g, '');
    if (!/^\d+$/.test(projectId)) return null;
    return {
      dsn: trimmed,
      ingestUrl: `${url.protocol}//${url.host}/api/${projectId}/envelope/`,
      publicKey: url.username,
    };
  } catch {
    return null;
  }
}

export function scrubObservabilityText(text: string): string {
  return text
    .replace(/\?[^\s'"`)]+/g, '?[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[EMAIL]')
    .replace(UUID_RE, ':id')
    .replace(/(?<!\d)\d{14}(?!\d)/g, '[ABHA]')
    .replace(/(?:\+?\d[\d\s-]{8,14}\d)/g, '[PHONE]');
}

export function scrubRoutePath(route: string | undefined): string {
  if (!route) return '/';
  const pathOnly = route.split('?')[0]?.split('#')[0] ?? '/';
  return (pathOnly || '/').replace(UUID_RE, ':id');
}

export function buildGlitchTipEnvelope(
  parsed: ParsedGlitchTipDsn,
  error: unknown,
  ctx: GlitchTipContext = {},
): string {
  const errObj = error instanceof Error ? error : new Error(String(error ?? 'Unknown error'));
  const eventId = globalThis.crypto.randomUUID().replace(/-/g, '');
  const sentAt = new Date().toISOString();
  const header = JSON.stringify({ event_id: eventId, sent_at: sentAt, dsn: parsed.dsn });
  const itemHeader = JSON.stringify({ type: 'event' });
  const event = JSON.stringify({
    event_id: eventId,
    timestamp: sentAt,
    platform: ctx.platform ?? 'node',
    level: 'error',
    environment: ctx.environment ?? process.env.NODE_ENV ?? 'development',
    tags: {
      service: ctx.service ?? 'clinic-app',
      ...(ctx.method ? { method: ctx.method } : {}),
      ...(ctx.route ? { route: scrubRoutePath(ctx.route) } : {}),
      ...(ctx.requestId ? { request_id: ctx.requestId } : {}),
    },
    exception: {
      values: [
        {
          type: errObj.name || 'Error',
          value: scrubObservabilityText(errObj.message || 'Unhandled error').slice(0, 500),
        },
      ],
    },
  });
  return `${header}\n${itemHeader}\n${event}\n`;
}

export async function reportErrorToGlitchTip(
  error: unknown,
  ctx: GlitchTipContext = {},
  dsnOverride?: string,
): Promise<boolean> {
  const rawDsn =
    dsnOverride ??
    (typeof process !== 'undefined' ? process.env.GLITCHTIP_DSN : undefined);
  const parsed = parseGlitchTipDsn(rawDsn);
  if (!parsed) return false;
  try {
    const body = buildGlitchTipEnvelope(parsed, error, ctx);
    const response = await fetch(parsed.ingestUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-sentry-envelope',
        'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${parsed.publicKey}, sentry_client=clinic-glitchtip/1.0`,
      },
      body,
      signal: AbortSignal.timeout(2500),
    });
    return response.ok;
  } catch {
    return false;
  }
}
