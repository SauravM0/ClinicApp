'use client';

import { useCallback, useRef, useState } from 'react';
import { clearIdem, idemKey } from './api';

export function usePortalAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const keys = useRef(new Map<string, string>());

  const run = useCallback(async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Request failed');
    } finally {
      setBusy(false);
    }
  }, []);

  const getKey = useCallback((body: unknown) => idemKey(keys.current, body), []);
  const dropKey = useCallback((body: unknown) => clearIdem(keys.current, body), []);

  return { busy, error, notice, setError, setNotice, run, getKey, dropKey };
}
