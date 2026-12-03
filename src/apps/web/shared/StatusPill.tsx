'use client';

import { statusTone } from './status-tone';

const TONE_CLASS: Record<ReturnType<typeof statusTone>, string> = {
  ok: 'pill pill-ok',
  warn: 'pill pill-warn',
  danger: 'pill pill-danger',
  neutral: 'pill',
};

export function StatusPill({ value, label }: { value: string; label?: string }) {
  return <span className={TONE_CLASS[statusTone(value)]}>{label ?? value}</span>;
}
