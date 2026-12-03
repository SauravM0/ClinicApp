import { apiRequest } from '../../shared/api';
import type { PortalNavItem } from '../../shared/PortalShell';
import type { LabOrder } from '../../shared/types';

export const LAB_DEFAULT_EMAIL = 'lab@alpha.test';

export const LAB_NAV: PortalNavItem[] = [
  { href: '/lab', label: 'Lab TAT Board' },
  { href: '/lab/orders', label: 'Orders & Samples' },
  { href: '/lab/results', label: 'Result Entry' },
  { href: '/lab/alerts', label: 'Critical Alerts' },
];

export function formatLabResult(order: LabOrder): string {
  const parts: string[] = [];
  if (order.result_value !== null && order.result_value !== undefined) {
    parts.push(String(order.result_value));
  }
  if (order.result_text) {
    parts.push(order.result_text);
  }
  return parts.length > 0 ? parts.join(' · ') : '—';
}

export async function collectLabSample(
  token: string,
  orderId: string,
  getKey: (body: unknown) => string,
  dropKey: (body: unknown) => void,
): Promise<string> {
  const sampleBarcode = `LAB-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const body = { sample_barcode: sampleBarcode };
  const keyScope = { action: 'sample', orderId, sampleBarcode };
  await apiRequest(`/lab/orders/${orderId}/sample`, token, {
    body,
    idempotencyKey: getKey(keyScope),
  });
  dropKey(keyScope);
  return sampleBarcode;
}

export async function startLabProcess(
  token: string,
  orderId: string,
  getKey: (body: unknown) => string,
  dropKey: (body: unknown) => void,
): Promise<void> {
  const keyScope = { action: 'process', orderId };
  await apiRequest(`/lab/orders/${orderId}/process`, token, {
    body: {},
    idempotencyKey: getKey(keyScope),
  });
  dropKey(keyScope);
}
