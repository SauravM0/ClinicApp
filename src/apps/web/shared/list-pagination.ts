export interface ListPageMetadata {
  total: number | null;
  nextOffset: number | null;
}

export function readListPageMetadata(headers: Pick<Headers, 'get'>): ListPageMetadata {
  const totalHeader = headers.get('X-Total-Count');
  const nextHeader = headers.get('X-Next-Offset');
  const total = totalHeader !== null && /^\d+$/.test(totalHeader) ? Number(totalHeader) : null;
  const nextOffset = nextHeader !== null && /^\d+$/.test(nextHeader) ? Number(nextHeader) : null;
  return {
    total: total !== null && Number.isSafeInteger(total) ? total : null,
    nextOffset: nextOffset !== null && Number.isSafeInteger(nextOffset) ? nextOffset : null,
  };
}

export function appendUniqueById<T extends { id: string }>(current: T[], next: T[]): T[] {
  const seen = new Set(current.map(item => item.id));
  const result = [...current];
  for (const item of next) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    result.push(item);
  }
  return result;
}
