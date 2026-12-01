export function formatPaiseToINR(paise: number | null | undefined): string {
  const safe = typeof paise === "number" && Number.isFinite(paise) ? paise : 0;
  const rupees = safe / 100;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(rupees);
}

export function parseRupeesToPaise(input: string | number): number {
  const numeric = typeof input === "number" ? input : Number(String(input).trim());
  if (!Number.isFinite(numeric) || numeric < 0) return 0;
  return Math.round(numeric * 100);
}

export function formatBpsToPercent(bps: number | null | undefined): string {
  const safe = typeof bps === "number" && Number.isFinite(bps) ? bps : 0;
  return `${(safe / 100).toFixed(safe % 100 === 0 ? 0 : 2)}%`;
}

export function formatIstDateTime(isoUtc: string | null | undefined): string {
  if (!isoUtc) return "—";
  const d = new Date(isoUtc);
  if (Number.isNaN(d.getTime())) return isoUtc;
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(d);
}

export function formatIstDate(isoDateOrUtc: string | null | undefined): string {
  if (!isoDateOrUtc) return "—";
  const d = new Date(isoDateOrUtc);
  if (Number.isNaN(d.getTime())) return isoDateOrUtc;
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(d);
}

export function computeBmi(heightCm?: number, weightKg?: number): string {
  if (!heightCm || !weightKg || heightCm <= 0 || weightKg <= 0) return "—";
  const m = heightCm / 100;
  return (weightKg / (m * m)).toFixed(1);
}
