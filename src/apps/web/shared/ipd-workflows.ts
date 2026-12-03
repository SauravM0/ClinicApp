export function parseRupeesToPaise(value: string): number {
  const normalized = value.trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) {
    if (/^-/.test(normalized)) throw new Error('Enter a valid non-negative amount.');
    if (/^\d+\.\d{3,}$/.test(normalized)) throw new Error('Enter an amount with at most two decimal places.');
    throw new Error('Enter a valid non-negative amount.');
  }
  const [rupees = '0', fraction = ''] = normalized.split('.');
  const paise = Number(rupees) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(paise)) throw new Error('Amount is too large.');
  return paise;
}

export function canSettleClaim(status: string): boolean {
  return status === 'APPROVED' || status === 'PARTIAL';
}
