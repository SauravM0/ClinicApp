const UUID_SEGMENT_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

export function sanitizeUmamiUrl(rawPath: string): string {
  const withoutHash = (rawPath || '/').split('#')[0] ?? '/';
  const withoutQuery = withoutHash.split('?')[0] ?? '/';
  const normalized = (withoutQuery || '/').replace(UUID_SEGMENT_RE, ':id');
  return normalized.startsWith('/') ? normalized : `/${normalized}`;
}

export function isUmamiConfigured(scriptUrl: string | undefined, websiteId: string | undefined): boolean {
  if (!scriptUrl?.trim() || !websiteId?.trim()) return false;
  try {
    const parsed = new URL(scriptUrl.trim());
    return ['http:', 'https:'].includes(parsed.protocol);
  } catch {
    return false;
  }
}
