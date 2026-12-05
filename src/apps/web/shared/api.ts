import type { ListPageMetadata } from './list-pagination';
import { readListPageMetadata } from './list-pagination';
import { reportErrorToGlitchTip } from '../../../packages/observability/glitchtip';

export const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4100';

export function rupees(paise: number): string {
  return `₹${(paise / 100).toFixed(2)}`;
}

export function idemKey(cache: Map<string, string>, body: unknown): string {
  const k = JSON.stringify(body);
  let v = cache.get(k);
  if (!v) {
    v = crypto.randomUUID();
    cache.set(k, v);
  }
  return v;
}

export function clearIdem(cache: Map<string, string>, body: unknown): void {
  cache.delete(JSON.stringify(body));
}

export interface ApiRequestOptions {
  body?: unknown;
  idempotencyKey?: string;
  method?: string;
  onPage?: (meta: ListPageMetadata) => void;
}

let onUnauthorizedHandler: (() => void) | null = null;
export function setUnauthorizedHandler(handler: (() => void) | null): void {
  onUnauthorizedHandler = handler;
}

export async function apiRequest<T>(path: string, token: string, opts: ApiRequestOptions = {}): Promise<T> {
  const verb = opts.method ?? (opts.body === undefined ? 'GET' : 'POST');
  const response = await fetch(API_BASE + path, {
    method: verb,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(opts.idempotencyKey ? { 'Idempotency-Key': opts.idempotencyKey } : {}),
    },
    ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
    cache: 'no-store',
  });
  const type = response.headers.get('content-type') ?? '';
  let data: unknown;
  if (type.includes('application/json')) {
    try {
      data = await response.json();
    } catch {
      data = null;
    }
  } else {
    const text = await response.text();
    data = { message: text.slice(0, 200) || `Request failed (${response.status})` };
  }
  if (!response.ok) {
    if (response.status === 401 && token && !path.startsWith('/auth/')) {
      onUnauthorizedHandler?.();
    }
    const message = (data as { message?: string })?.message ?? `Request failed (${response.status})`;
    if (response.status >= 500) {
      void reportErrorToGlitchTip(
        new Error(message),
        { service: 'clinic-web', platform: 'javascript', method: verb, route: path },
        process.env.NEXT_PUBLIC_GLITCHTIP_DSN,
      );
    }
    throw new Error(message);
  }
  if (opts.onPage) opts.onPage(readListPageMetadata(response.headers));
  return data as T;
}

export async function downloadApiBlob(path: string, token: string, filename: string): Promise<void> {
  const response = await fetch(API_BASE + path, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!response.ok) throw new Error(`Download failed (${response.status})`);
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = window.document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}
