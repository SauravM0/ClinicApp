'use client';

import { useEffect, useState } from 'react';
import { apiRequest } from '../../shared/api';
import { useClinicAuth } from '../../shared/auth';
import { PortalShell } from '../../shared/PortalShell';
import type { ScheduleH1Entry } from '../../shared/types';
import { usePortalAction } from '../../shared/useAction';
import {
  formatIstTimestamp,
  isPharmacyOperator,
  MEDICAL_CAPTION,
  MEDICAL_DEFAULT_EMAIL,
  MEDICAL_NAV,
} from './MedicalNav';

export function ScheduleH1View() {
  const { token, context, moduleEnabled } = useClinicAuth();
  const { error, setError } = usePortalAction();
  const [entries, setEntries] = useState<ScheduleH1Entry[]>([]);
  const [loading, setLoading] = useState(false);

  const canViewRegister = isPharmacyOperator(context?.role);
  const pharmacyEnabled = moduleEnabled('PHARMACY');

  useEffect(() => {
    if (!token || !context || !pharmacyEnabled || !canViewRegister) return;
    let active = true;
    setLoading(true);
    setError('');

    apiRequest<ScheduleH1Entry[]>('/pharmacy/schedule-h1', token)
      .then(rows => {
        if (!active) return;
        setEntries(rows);
      })
      .catch(err => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to load Schedule H1 register');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [token, context, pharmacyEnabled, canViewRegister, setError]);

  return (
    <PortalShell
      portal="medical"
      caption={MEDICAL_CAPTION}
      title="Schedule H1 Register"
      subtitle="Statutory Drugs & Cosmetics Schedule H1 dispense log with prescriber registration and patient address."
      nav={MEDICAL_NAV}
      error={error}
      defaultEmail={MEDICAL_DEFAULT_EMAIL}
    >
      {!pharmacyEnabled ? (
        <section className="card">
          <p className="muted">Pharmacy module is disabled for this branch.</p>
        </section>
      ) : !canViewRegister ? (
        <section className="card">
          <div className="card-title">
            <h2>Statutory register restricted</h2>
            <span className="pill">ROLE GATE</span>
          </div>
          <p className="muted">
            Only pharmacist and admin roles are authorized to view the Schedule H1 statutory register.
          </p>
        </section>
      ) : (
        <section className="card">
          <div className="card-title">
            <h2>Schedule H1 entries</h2>
            <span className="pill">{loading ? 'LOADING…' : `${entries.length} ENTRIES`}</span>
          </div>
          <p className="muted">Immutable audit trail populated automatically on Schedule H1 dispensing.</p>
          {entries.length === 0 ? (
            <p className="empty">{loading ? 'Loading Schedule H1 entries…' : 'No Schedule H1 dispenses recorded yet.'}</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Dispensed At</th>
                    <th>Drug Name</th>
                    <th>Batch No</th>
                    <th>Qty</th>
                    <th>Patient</th>
                    <th>Patient Address</th>
                    <th>Prescriber Reg No</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map(entry => (
                    <tr key={entry.id}>
                      <td>{formatIstTimestamp(entry.created_at)}</td>
                      <td>{entry.drug_name}</td>
                      <td className="reference">{entry.batch_no}</td>
                      <td>{entry.quantity}</td>
                      <td>{entry.patient_name}</td>
                      <td>{entry.patient_address}</td>
                      <td className="reference">{entry.doctor_reg_no}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </PortalShell>
  );
}
