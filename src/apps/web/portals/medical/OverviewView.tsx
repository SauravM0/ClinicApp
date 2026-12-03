'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { apiRequest } from '../../shared/api';
import { useClinicAuth } from '../../shared/auth';
import { PortalShell } from '../../shared/PortalShell';
import type { PharmacyBatch, PharmacyItem, PharmacyReturn } from '../../shared/types';
import { usePortalAction } from '../../shared/useAction';
import {
  isPharmacyOperator,
  istTodayDate,
  MEDICAL_CAPTION,
  MEDICAL_DEFAULT_EMAIL,
  MEDICAL_NAV,
  shortIsoDate,
} from './MedicalNav';

export function OverviewView() {
  const { token, context, moduleEnabled } = useClinicAuth();
  const { error, setError } = usePortalAction();
  const [items, setItems] = useState<PharmacyItem[]>([]);
  const [batches, setBatches] = useState<PharmacyBatch[]>([]);
  const [returns, setReturns] = useState<PharmacyReturn[]>([]);
  const [loading, setLoading] = useState(false);

  const canSeeReturns = isPharmacyOperator(context?.role);
  const pharmacyEnabled = moduleEnabled('PHARMACY');

  useEffect(() => {
    if (!token || !context) return;
    let active = true;
    setLoading(true);
    setError('');
    const returnsPromise = canSeeReturns
      ? apiRequest<PharmacyReturn[]>('/pharmacy/returns', token)
      : Promise.resolve<PharmacyReturn[]>([]);

    Promise.all([
      apiRequest<PharmacyItem[]>('/pharmacy/items', token),
      apiRequest<PharmacyBatch[]>('/pharmacy/batches', token),
      returnsPromise,
    ])
      .then(([itemRows, batchRows, returnRows]) => {
        if (!active) return;
        setItems(itemRows);
        setBatches(batchRows);
        setReturns(returnRows);
      })
      .catch(err => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to load pharmacy overview');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [token, context, canSeeReturns, setError]);

  const today = istTodayDate();
  const sellableBatches = batches.filter(
    batch => !batch.quarantined && batch.qty_on_hand > 0 && shortIsoDate(batch.expiry_date) > today,
  ).length;
  const quarantinedReturns = returns.filter(entry => entry.status === 'QUARANTINED').length;
  const quickLinks = MEDICAL_NAV.filter(
    item => item.href !== '/medical' && (!item.module || moduleEnabled(item.module)),
  );

  return (
    <PortalShell
      portal="medical"
      caption={MEDICAL_CAPTION}
      title="Medicine & Pharmacy"
      subtitle="FEFO dispensing, stock receipts, quarantine returns, ward indents, and Schedule H1 register."
      nav={MEDICAL_NAV}
      error={error}
      defaultEmail={MEDICAL_DEFAULT_EMAIL}
    >
      <section className="stats" aria-label="Pharmacy snapshot">
        <div>
          <strong>{loading ? '…' : items.length}</strong>
          <span>Active items</span>
        </div>
        <div>
          <strong>{loading ? '…' : sellableBatches}</strong>
          <span>Sellable batches</span>
        </div>
        {canSeeReturns && (
          <div>
            <strong>{loading ? '…' : quarantinedReturns}</strong>
            <span>Quarantined returns</span>
          </div>
        )}
      </section>

      <section className="card">
        <div className="card-title">
          <h2>Pharmacy workflows</h2>
          <span className="pill">{pharmacyEnabled ? 'PHARMACY ACTIVE' : 'PHARMACY DISABLED'}</span>
        </div>
        <p className="muted">Open an operational queue for dispensing, inventory intake, returns QA, or IPD ward stock.</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '.75rem' }}>
          {quickLinks.map(item => (
            <Link key={item.href} href={item.href} className="btn-link">
              {item.label}
            </Link>
          ))}
        </div>
      </section>
    </PortalShell>
  );
}
