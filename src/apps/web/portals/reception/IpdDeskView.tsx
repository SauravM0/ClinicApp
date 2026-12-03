'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { apiRequest, rupees } from '../../shared/api';
import { useClinicAuth } from '../../shared/auth';
import { PortalShell } from '../../shared/PortalShell';
import { StatusPill } from '../../shared/StatusPill';
import type { Doctor, IpdAdmission, IpdBed, IpdWard, NursingMar, Patient } from '../../shared/types';
import { usePortalAction } from '../../shared/useAction';
import {
  formatIstDateTime,
  RECEPTION_DEFAULT_EMAIL,
  RECEPTION_NAV,
  toIsoOffset,
} from './ReceptionNav';

export function IpdDeskView() {
  const { token, context, moduleEnabled } = useClinicAuth();
  const { busy, error, notice, setError, setNotice, run, getKey, dropKey } = usePortalAction();
  const ipdEnabled = moduleEnabled('IPD');
  const canManageMar = context?.role === 'nurse' || context?.role === 'doctor';

  const [patients, setPatients] = useState<Patient[]>([]);
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [wards, setWards] = useState<IpdWard[]>([]);
  const [beds, setBeds] = useState<IpdBed[]>([]);
  const [admissions, setAdmissions] = useState<IpdAdmission[]>([]);

  const [patientId, setPatientId] = useState('');
  const [doctorId, setDoctorId] = useState('');
  const [bedId, setBedId] = useState('');
  const [admissionReason, setAdmissionReason] = useState('');
  const [isMlc, setIsMlc] = useState(false);

  const [transferTargets, setTransferTargets] = useState<Record<string, string>>({});
  const [transferReasons, setTransferReasons] = useState<Record<string, string>>({});

  const [marAdmissionId, setMarAdmissionId] = useState('');
  const [marEntries, setMarEntries] = useState<NursingMar[]>([]);
  const [medName, setMedName] = useState('');
  const [dose, setDose] = useState('');
  const [route, setRoute] = useState('');
  const [scheduledAt, setScheduledAt] = useState('');
  const [marNotes, setMarNotes] = useState('');

  const loadIpdData = useCallback(async () => {
    if (!token || !ipdEnabled) return;
    const [patientRows, doctorRows, wardRows, bedRows, admissionRows] = await Promise.all([
      apiRequest<Patient[]>('/patients?limit=200&offset=0', token),
      apiRequest<Doctor[]>('/doctors', token),
      apiRequest<IpdWard[]>('/ipd/wards', token),
      apiRequest<IpdBed[]>('/ipd/beds', token),
      apiRequest<IpdAdmission[]>('/ipd/admissions', token),
    ]);
    setPatients(patientRows);
    setDoctors(doctorRows);
    setWards(wardRows);
    setBeds(bedRows);
    setAdmissions(admissionRows);

    if (patientRows.length > 0) setPatientId(prev => prev || patientRows[0].id);
    if (doctorRows.length > 0) setDoctorId(prev => prev || doctorRows[0].id);
    const availableBeds = bedRows.filter(b => b.status === 'AVAILABLE');
    setBedId(prev => (prev && availableBeds.some(b => b.id === prev) ? prev : availableBeds[0]?.id ?? ''));
  }, [token, ipdEnabled]);

  useEffect(() => {
    if (!token || !ipdEnabled) return;
    void loadIpdData().catch(e => {
      setError(e instanceof Error ? e.message : 'Failed to load IPD desk');
    });
  }, [token, ipdEnabled, loadIpdData, setError]);

  const loadMar = useCallback(
    async (admissionId: string) => {
      if (!token || !admissionId) return;
      const rows = await apiRequest<NursingMar[]>(`/ipd/admissions/${admissionId}/mar`, token);
      setMarEntries(rows);
    },
    [token],
  );

  function handleAdmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      if (!patientId || !doctorId || !bedId) {
        throw new Error('Select a patient, doctor, and available bed.');
      }
      const trimmedReason = admissionReason.trim();
      if (!trimmedReason) throw new Error('Enter an admission reason.');
      const body = {
        patient_id: patientId,
        doctor_id: doctorId,
        bed_id: bedId,
        admission_reason: trimmedReason,
        is_mlc: isMlc,
      };
      await apiRequest('/ipd/admissions', token, {
        body,
        idempotencyKey: getKey(body),
      });
      dropKey(body);
      setAdmissionReason('');
      setIsMlc(false);
      await loadIpdData();
      setNotice('Patient admitted.');
    });
  }

  function handleCleanBed(bed: IpdBed) {
    void run(async () => {
      const body = { target_status: 'AVAILABLE', expected_version: bed.version };
      await apiRequest(`/ipd/beds/${bed.id}/clean`, token, {
        body,
        idempotencyKey: getKey({ bedId: bed.id, ...body }),
      });
      dropKey({ bedId: bed.id, ...body });
      await loadIpdData();
      setNotice(`Bed ${bed.bed_code} marked available.`);
    });
  }

  function handleTransferBed(event: FormEvent<HTMLFormElement>, adm: IpdAdmission, defaultTargetId: string) {
    event.preventDefault();
    void run(async () => {
      const targetBedId = transferTargets[adm.id] || defaultTargetId;
      if (!targetBedId) throw new Error('Select an available target bed.');
      const reason = transferReasons[adm.id]?.trim();
      const body: Record<string, unknown> = {
        target_bed_id: targetBedId,
        expected_version: adm.version,
        ...(reason ? { reason } : {}),
      };
      await apiRequest(`/ipd/admissions/${adm.id}/transfer`, token, {
        body,
        idempotencyKey: getKey({ admissionId: adm.id, ...body }),
      });
      dropKey({ admissionId: adm.id, ...body });
      setTransferReasons(prev => ({ ...prev, [adm.id]: '' }));
      await loadIpdData();
      setNotice(`Transferred ${adm.patient_name} to new bed.`);
    });
  }

  function handleOpenMar(admissionId: string) {
    void run(async () => {
      setMarAdmissionId(admissionId);
      await loadMar(admissionId);
    });
  }

  function handleAddMar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!marAdmissionId) return;
    void run(async () => {
      const body: Record<string, unknown> = {
        medication_name: medName.trim(),
        dose: dose.trim(),
        route: route.trim(),
        scheduled_at: toIsoOffset(scheduledAt),
        ...(marNotes.trim() ? { notes: marNotes.trim() } : {}),
      };
      await apiRequest(`/ipd/admissions/${marAdmissionId}/mar`, token, {
        body,
        idempotencyKey: getKey({ admissionId: marAdmissionId, ...body }),
      });
      dropKey({ admissionId: marAdmissionId, ...body });
      setMedName('');
      setDose('');
      setRoute('');
      setScheduledAt('');
      setMarNotes('');
      await loadMar(marAdmissionId);
      setNotice('MAR order added.');
    });
  }

  function handleMarkGiven(entry: NursingMar) {
    void run(async () => {
      const body = { status: 'GIVEN' as const };
      await apiRequest(`/ipd/mar/${entry.id}/administer`, token, {
        body,
        idempotencyKey: getKey({ marId: entry.id, ...body }),
      });
      dropKey({ marId: entry.id, ...body });
      if (marAdmissionId) await loadMar(marAdmissionId);
      setNotice(`MAR ${entry.medication_name} marked given.`);
    });
  }

  function handleCompleteDischarge(adm: IpdAdmission) {
    void run(async () => {
      const body = { expected_version: adm.version };
      await apiRequest(`/ipd/admissions/${adm.id}/discharge-complete`, token, {
        body,
        idempotencyKey: getKey({ admissionId: adm.id, ...body }),
      });
      dropKey({ admissionId: adm.id, ...body });
      await loadIpdData();
      setNotice(`Physical discharge completed for ${adm.patient_name}.`);
    });
  }

  const availableBeds = beds.filter(b => b.status === 'AVAILABLE');
  const activeAdmissions = admissions.filter(a => !['DISCHARGED', 'CANCELLED'].includes(a.status));
  const marAdmission = admissions.find(a => a.id === marAdmissionId) ?? null;

  return (
    <PortalShell
      portal="reception"
      caption="RECEPTION & DESK"
      title="IPD Desk & Bed Board"
      subtitle="Admit patients, manage bed transfers and cleaning turnaround, view Nursing MAR, and finalize physical discharge."
      nav={RECEPTION_NAV}
      defaultEmail={RECEPTION_DEFAULT_EMAIL}
      error={error}
      notice={notice}
    >
      {!ipdEnabled ? (
        <section className="card">
          <h2>IPD module disabled</h2>
          <p className="muted">The IPD module is currently disabled for this branch.</p>
        </section>
      ) : (
        <>
          <section className="stats" aria-label="IPD snapshot">
            <div>
              <strong>{beds.length}</strong>
              <span>Total ward beds</span>
            </div>
            <div>
              <strong>{availableBeds.length}</strong>
              <span>Available beds</span>
            </div>
            <div>
              <strong>{activeAdmissions.length}</strong>
              <span>Active admissions</span>
            </div>
          </section>

          <div className="forms-grid">
            <section className="card">
              <div className="card-title">
                <h2>Admit patient</h2>
                <span className="pill">IPD INTAKE</span>
              </div>
              <form onSubmit={handleAdmit}>
                <div className="field-row">
                  <label>
                    Patient
                    <select
                      name="patient_id"
                      value={patientId}
                      onChange={e => setPatientId(e.target.value)}
                      required
                    >
                      <option value="">Select patient…</option>
                      {patients.map(p => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.uhid})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Doctor
                    <select
                      name="doctor_id"
                      value={doctorId}
                      onChange={e => setDoctorId(e.target.value)}
                      required
                    >
                      <option value="">Select doctor…</option>
                      {doctors.map(d => (
                        <option key={d.id} value={d.id}>
                          {d.display_name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <label>
                  Available bed
                  <select
                    name="bed_id"
                    value={bedId}
                    onChange={e => setBedId(e.target.value)}
                    required
                  >
                    <option value="">Select available bed…</option>
                    {availableBeds.map(b => (
                      <option key={b.id} value={b.id}>
                        {b.bed_code} · {b.ward_name} ({rupees(b.daily_tariff_paise)}/day)
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Admission reason
                  <input
                    name="admission_reason"
                    value={admissionReason}
                    onChange={e => setAdmissionReason(e.target.value)}
                    placeholder="Reason for inpatient admission"
                    maxLength={500}
                    required
                  />
                </label>
                <label className="checkbox">
                  <input
                    type="checkbox"
                    name="is_mlc"
                    checked={isMlc}
                    onChange={e => setIsMlc(e.target.checked)}
                  />
                  Medico-legal case (MLC)
                </label>
                <button type="submit" disabled={busy || availableBeds.length === 0}>
                  Admit patient
                </button>
              </form>
            </section>

            <section className="card">
              <div className="card-title">
                <h2>Wards tariff</h2>
                <span className="pill">{wards.length} WARDS</span>
              </div>
              {wards.length === 0 ? (
                <p className="empty">No active wards configured.</p>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Code</th>
                        <th>Ward</th>
                        <th>Type</th>
                        <th>Daily tariff</th>
                        <th>Available / Total</th>
                        <th>Cleaning</th>
                      </tr>
                    </thead>
                    <tbody>
                      {wards.map(w => (
                        <tr key={w.id}>
                          <td className="reference">{w.code}</td>
                          <td>{w.name}</td>
                          <td>{w.ward_type}</td>
                          <td>{rupees(w.daily_tariff_paise)}</td>
                          <td>
                            {w.available_beds} / {w.total_beds}
                          </td>
                          <td>{w.cleaning_beds}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>

          <section className="card bookings">
            <div className="card-title">
              <h2>Bed Board</h2>
              <span className="pill">{beds.length} BEDS</span>
            </div>
            {beds.length === 0 ? (
              <p className="empty">No beds configured for this branch.</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Bed</th>
                      <th>Ward</th>
                      <th>Type</th>
                      <th>Tariff</th>
                      <th>Status</th>
                      <th>Occupant</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {beds.map(bed => (
                      <tr key={bed.id}>
                        <td className="reference">{bed.bed_code}</td>
                        <td>{bed.ward_name}</td>
                        <td>{bed.ward_type}</td>
                        <td>{rupees(bed.daily_tariff_paise)}</td>
                        <td>
                          <StatusPill value={bed.status} />
                        </td>
                        <td>
                          {bed.patient_name ? `${bed.patient_name} (${bed.uhid ?? ''})` : '—'}
                        </td>
                        <td>
                          {bed.status === 'CLEANING' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleCleanBed(bed)}
                            >
                              Mark Clean / Available
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="bookings" aria-label="Admissions">
            <div className="card-title" style={{ marginBottom: '1rem' }}>
              <h2>Admissions</h2>
              <span className="pill">{admissions.length}</span>
            </div>
            {admissions.length === 0 ? (
              <section className="card">
                <p className="empty">No admissions recorded yet.</p>
              </section>
            ) : (
              <div style={{ display: 'grid', gap: '1rem' }}>
                {admissions.map(adm => {
                  const transferOptions = availableBeds.filter(b => b.id !== adm.current_bed_id);
                  const selectedTarget = transferTargets[adm.id] ?? transferOptions[0]?.id ?? '';
                  return (
                    <article key={adm.id} className="card">
                      <div className="card-title">
                        <h3>
                          {adm.patient_name} <span className="reference">({adm.uhid})</span>
                        </h3>
                        <span className="pill">{adm.status}</span>
                      </div>
                      <p className="muted">
                        Bed: <strong>{adm.ward_code} / {adm.bed_code}</strong> ({rupees(adm.daily_tariff_paise)}/day) · Doctor:{' '}
                        {adm.doctor_name} · Admitted: {formatIstDateTime(adm.admitted_at)}
                        {adm.is_mlc ? ' · MLC' : ''}
                      </p>
                      <p>{adm.admission_reason}</p>

                      {adm.status === 'ADMITTED' && transferOptions.length > 0 && (
                        <form
                          onSubmit={e => handleTransferBed(e, adm, selectedTarget)}
                          style={{ marginBottom: '1rem' }}
                        >
                          <div className="field-row">
                            <label>
                              Transfer to bed
                              <select
                                name="target_bed_id"
                                value={selectedTarget}
                                onChange={e =>
                                  setTransferTargets(prev => ({ ...prev, [adm.id]: e.target.value }))
                                }
                              >
                                {transferOptions.map(b => (
                                  <option key={b.id} value={b.id}>
                                    {b.bed_code} · {b.ward_name} ({rupees(b.daily_tariff_paise)}/day)
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label>
                              Transfer reason <span>(optional)</span>
                              <input
                                name="reason"
                                value={transferReasons[adm.id] ?? ''}
                                onChange={e =>
                                  setTransferReasons(prev => ({ ...prev, [adm.id]: e.target.value }))
                                }
                                placeholder="Step-down / clinical upgrade"
                              />
                            </label>
                          </div>
                          <div>
                            <button type="submit" className="secondary" disabled={busy}>
                              Transfer bed
                            </button>
                          </div>
                        </form>
                      )}

                      <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="secondary"
                          disabled={busy}
                          onClick={() => handleOpenMar(adm.id)}
                        >
                          Open MAR
                        </button>
                        {adm.status === 'BILL_SETTLED' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleCompleteDischarge(adm)}
                          >
                            Complete physical discharge
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          {marAdmission && (
            <section className="card bookings">
              <div className="card-title">
                <h2>Nursing MAR · {marAdmission.patient_name}</h2>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    setMarAdmissionId('');
                    setMarEntries([]);
                  }}
                >
                  Close MAR
                </button>
              </div>
              {canManageMar && ['ADMITTED', 'CLINICALLY_DISCHARGED'].includes(marAdmission.status) && (
                <form onSubmit={handleAddMar} style={{ marginBottom: '1.2rem' }}>
                  <div className="field-row">
                    <label>
                      Medication
                      <input
                        name="medication_name"
                        value={medName}
                        onChange={e => setMedName(e.target.value)}
                        placeholder="Paracetamol 500mg"
                        required
                      />
                    </label>
                    <label>
                      Dose
                      <input
                        name="dose"
                        value={dose}
                        onChange={e => setDose(e.target.value)}
                        placeholder="500 mg"
                        required
                      />
                    </label>
                  </div>
                  <div className="field-row">
                    <label>
                      Route
                      <input
                        name="route"
                        value={route}
                        onChange={e => setRoute(e.target.value)}
                        placeholder="Oral"
                        required
                      />
                    </label>
                    <label>
                      Scheduled at
                      <input
                        name="scheduled_at"
                        type="datetime-local"
                        step="1"
                        value={scheduledAt}
                        onChange={e => setScheduledAt(e.target.value)}
                        required
                      />
                    </label>
                  </div>
                  <label>
                    Notes <span>(optional)</span>
                    <input
                      name="notes"
                      value={marNotes}
                      onChange={e => setMarNotes(e.target.value)}
                      placeholder="After food"
                    />
                  </label>
                  <div>
                    <button type="submit" disabled={busy}>
                      Add MAR order
                    </button>
                  </div>
                </form>
              )}
              {marEntries.length === 0 ? (
                <p className="empty">No MAR entries logged for this admission.</p>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Medication</th>
                        <th>Dose</th>
                        <th>Route</th>
                        <th>Scheduled</th>
                        <th>Status</th>
                        <th>Notes</th>
                        <th>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {marEntries.map(entry => (
                        <tr key={entry.id}>
                          <td>{entry.medication_name}</td>
                          <td>{entry.dose}</td>
                          <td>{entry.route}</td>
                          <td>{formatIstDateTime(entry.scheduled_at)}</td>
                          <td>
                            <span className="pill">{entry.status}</span>
                          </td>
                          <td>{entry.notes ?? '—'}</td>
                          <td>
                            {entry.status === 'SCHEDULED' && canManageMar && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleMarkGiven(entry)}
                              >
                                Mark Given
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
        </>
      )}
    </PortalShell>
  );
}
