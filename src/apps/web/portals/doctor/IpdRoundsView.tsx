'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { apiRequest } from '../../shared/api';
import { useClinicAuth } from '../../shared/auth';
import { PortalShell } from '../../shared/PortalShell';
import type { IpdAdmission, IpdBed, NursingMar } from '../../shared/types';
import { usePortalAction } from '../../shared/useAction';
import { DOCTOR_DEFAULT_EMAIL, DOCTOR_NAV } from './DoctorNav';

function defaultLocalDatetime(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

function IpdRoundsContent({
  action,
}: {
  action: ReturnType<typeof usePortalAction>;
}) {
  const { token, context, moduleEnabled } = useClinicAuth();
  const { setError, setNotice, run, getKey, dropKey } = action;
  const ipdEnabled = moduleEnabled('IPD');

  const [admissions, setAdmissions] = useState<IpdAdmission[]>([]);
  const [beds, setBeds] = useState<IpdBed[]>([]);
  const [selectedAdmissionId, setSelectedAdmissionId] = useState('');
  const [marEntries, setMarEntries] = useState<NursingMar[]>([]);
  const [marLoadedForId, setMarLoadedForId] = useState('');
  const [loading, setLoading] = useState(false);

  const [targetBedId, setTargetBedId] = useState('');
  const [transferReason, setTransferReason] = useState('');

  const [medicationName, setMedicationName] = useState('');
  const [dose, setDose] = useState('');
  const [route, setRoute] = useState('IV');
  const [scheduledAt, setScheduledAt] = useState(defaultLocalDatetime);
  const [marNotes, setMarNotes] = useState('');

  const [finalDiagnosis, setFinalDiagnosis] = useState('');
  const [hospitalCourse, setHospitalCourse] = useState('');
  const [dischargeAdvice, setDischargeAdvice] = useState('');
  const [followUpDate, setFollowUpDate] = useState('');

  const loadIpdData = useCallback(async () => {
    if (!token || !ipdEnabled) return;
    setLoading(true);
    try {
      const [admissionRows, bedRows] = await Promise.all([
        apiRequest<IpdAdmission[]>('/ipd/admissions', token),
        apiRequest<IpdBed[]>('/ipd/beds', token),
      ]);
      setAdmissions(admissionRows);
      setBeds(bedRows);
      setSelectedAdmissionId(prev => {
        if (prev && admissionRows.some(a => a.id === prev)) return prev;
        const firstAdmitted = admissionRows.find(a => a.status === 'ADMITTED');
        return firstAdmitted?.id ?? admissionRows[0]?.id ?? '';
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load IPD admissions');
    } finally {
      setLoading(false);
    }
  }, [token, ipdEnabled, setError]);

  const loadMar = useCallback(
    async (admissionId: string) => {
      if (!token || !ipdEnabled || !admissionId) return;
      setLoading(true);
      try {
        const rows = await apiRequest<NursingMar[]>(`/ipd/admissions/${admissionId}/mar`, token);
        setMarEntries(rows);
        setMarLoadedForId(admissionId);
        setSelectedAdmissionId(admissionId);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load MAR entries');
      } finally {
        setLoading(false);
      }
    },
    [token, ipdEnabled, setError],
  );

  useEffect(() => {
    void loadIpdData();
  }, [loadIpdData]);

  const selectedAdmission = admissions.find(a => a.id === selectedAdmissionId) ?? null;
  const availableBeds = useMemo(
    () => beds.filter(b => b.status === 'AVAILABLE' && b.id !== selectedAdmission?.current_bed_id),
    [beds, selectedAdmission?.current_bed_id],
  );

  useEffect(() => {
    if (availableBeds.length > 0 && !availableBeds.some(b => b.id === targetBedId)) {
      setTargetBedId(availableBeds[0].id);
    } else if (availableBeds.length === 0) {
      setTargetBedId('');
    }
  }, [availableBeds, targetBedId]);

  function handleTransferBed(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedAdmission || !targetBedId) return;
    const trimmedReason = transferReason.trim();
    const body = {
      target_bed_id: targetBedId,
      expected_version: selectedAdmission.version,
      ...(trimmedReason ? { reason: trimmedReason } : {}),
    };
    const idemScope = { op: 'ipd-transfer', admissionId: selectedAdmission.id, ...body };
    void run(async () => {
      await apiRequest(`/ipd/admissions/${selectedAdmission.id}/transfer`, token, {
        body,
        idempotencyKey: getKey(idemScope),
      });
      dropKey(idemScope);
      setTransferReason('');
      setNotice(`Transferred ${selectedAdmission.patient_name} to new bed.`);
      await loadIpdData();
    });
  }

  function handleAddMarOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedAdmission) return;
    void run(async () => {
      const parsedMs = Date.parse(scheduledAt);
      if (!scheduledAt || Number.isNaN(parsedMs)) {
        throw new Error('Enter a valid scheduled date and time.');
      }
      const trimmedNotes = marNotes.trim();
      const body = {
        medication_name: medicationName.trim(),
        dose: dose.trim(),
        route: route.trim(),
        scheduled_at: new Date(parsedMs).toISOString(),
        ...(trimmedNotes ? { notes: trimmedNotes } : {}),
      };
      const idemScope = { op: 'ipd-mar-add', admissionId: selectedAdmission.id, ...body };
      await apiRequest(`/ipd/admissions/${selectedAdmission.id}/mar`, token, {
        body,
        idempotencyKey: getKey(idemScope),
      });
      dropKey(idemScope);
      setMedicationName('');
      setDose('');
      setMarNotes('');
      setScheduledAt(defaultLocalDatetime());
      setNotice(`MAR order added for ${selectedAdmission.patient_name}.`);
      await loadMar(selectedAdmission.id);
    });
  }

  function handleMarkGiven(entry: NursingMar) {
    const body = { status: 'GIVEN' as const };
    const idemScope = { op: 'ipd-mar-given', marId: entry.id, ...body };
    void run(async () => {
      await apiRequest(`/ipd/mar/${entry.id}/administer`, token, {
        body,
        idempotencyKey: getKey(idemScope),
      });
      dropKey(idemScope);
      setNotice(`Marked ${entry.medication_name} as GIVEN.`);
      if (selectedAdmission) {
        await loadMar(selectedAdmission.id);
      }
    });
  }

  function handleClinicalDischarge(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedAdmission) return;
    const body = {
      expected_version: selectedAdmission.version,
      discharge_summary: {
        final_diagnosis: finalDiagnosis.trim(),
        hospital_course: hospitalCourse.trim(),
        discharge_advice: dischargeAdvice.trim(),
        ...(followUpDate ? { follow_up_date: followUpDate } : {}),
      },
    };
    const idemScope = { op: 'ipd-clinical-discharge', admissionId: selectedAdmission.id, ...body };
    void run(async () => {
      await apiRequest(`/ipd/admissions/${selectedAdmission.id}/clinical-discharge`, token, {
        body,
        idempotencyKey: getKey(idemScope),
      });
      dropKey(idemScope);
      setFinalDiagnosis('');
      setHospitalCourse('');
      setDischargeAdvice('');
      setFollowUpDate('');
      setNotice(`Clinical discharge authorized for ${selectedAdmission.patient_name}.`);
      await loadIpdData();
    });
  }

  if (!ipdEnabled) {
    return (
      <section className="card">
        <p className="empty">IPD module is disabled for this branch.</p>
      </section>
    );
  }

  const busy = action.busy || loading;
  const isDoctor = context?.role === 'doctor';
  const admittedCount = admissions.filter(a => a.status === 'ADMITTED').length;
  const availableBedCount = beds.filter(b => b.status === 'AVAILABLE').length;
  const marOpen = selectedAdmission !== null && marLoadedForId === selectedAdmission.id;

  return (
    <>
      <div className="stats">
        <div>
          <strong>{admissions.length}</strong>
          <span>Admissions</span>
        </div>
        <div>
          <strong>{admittedCount}</strong>
          <span>Currently admitted</span>
        </div>
        <div>
          <strong>{availableBedCount}</strong>
          <span>Available beds</span>
        </div>
      </div>

      <section className="card" style={{ marginBottom: '1.4rem' }}>
        <div className="card-title">
          <h2>IPD admissions &amp; bed stay history</h2>
          <button type="button" className="secondary" disabled={busy} onClick={() => void loadIpdData()}>
            Refresh
          </button>
        </div>
        <p className="muted">Select an admission to review stay segments, manage MAR orders, or discharge.</p>

        {admissions.length === 0 ? (
          <p className="empty">{loading ? 'Loading admissions…' : 'No IPD admissions found.'}</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Patient</th>
                  <th>Current Bed</th>
                  <th>Doctor</th>
                  <th>Status</th>
                  <th>Stay history</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {admissions.map(adm => (
                  <tr key={adm.id}>
                    <td>
                      <div>
                        <strong>{adm.patient_name}</strong>
                      </div>
                      <span className="reference">{adm.uhid}</span>
                      <div className="muted">{adm.admission_reason}</div>
                    </td>
                    <td>
                      <div>
                        {adm.ward_code} · {adm.bed_code}
                      </div>
                      <span className="muted">{adm.ward_type}</span>
                    </td>
                    <td>{adm.doctor_name}</td>
                    <td>
                      <span className="pill">{adm.status}</span>
                      {adm.is_mlc && (
                        <div style={{ marginTop: '0.25rem' }}>
                          <span className="pill">MLC</span>
                        </div>
                      )}
                    </td>
                    <td>
                      {adm.bed_stays.length === 0 ? (
                        <span className="muted">-</span>
                      ) : (
                        <ul style={{ margin: 0, paddingLeft: '1rem' }}>
                          {adm.bed_stays.map(stay => (
                            <li key={stay.id}>
                              {stay.ward_code}/{stay.bed_code} ·{' '}
                              {new Date(stay.started_at).toLocaleDateString()} →{' '}
                              {stay.ended_at ? new Date(stay.ended_at).toLocaleDateString() : 'Current'}
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="secondary"
                          disabled={busy}
                          onClick={() => setSelectedAdmissionId(adm.id)}
                        >
                          {selectedAdmissionId === adm.id ? 'Selected' : 'Select'}
                        </button>
                        <button type="button" disabled={busy} onClick={() => void loadMar(adm.id)}>
                          Open MAR
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {selectedAdmission && (
        <div className="forms-grid">
          <div style={{ display: 'grid', gap: '1.4rem', alignContent: 'start' }}>
            <section className="card">
              <div className="card-title">
                <h2>MAR · {selectedAdmission.patient_name}</h2>
                <span className="pill">{selectedAdmission.status}</span>
              </div>
              <p className="muted">
                Medication administration orders and bedside administration tracking.
              </p>

              {!marOpen ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void loadMar(selectedAdmission.id)}
                >
                  Open MAR
                </button>
              ) : (
                <div style={{ display: 'grid', gap: '1.2rem' }}>
                  {marEntries.length === 0 ? (
                    <p className="empty">No MAR orders recorded for this admission.</p>
                  ) : (
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>Medication</th>
                            <th>Dose / Route</th>
                            <th>Scheduled</th>
                            <th>Status</th>
                            <th>Action</th>
                          </tr>
                        </thead>
                        <tbody>
                          {marEntries.map(entry => (
                            <tr key={entry.id}>
                              <td>
                                <div>{entry.medication_name}</div>
                                {entry.notes && <span className="muted">{entry.notes}</span>}
                              </td>
                              <td>
                                {entry.dose} · {entry.route}
                              </td>
                              <td>{new Date(entry.scheduled_at).toLocaleString()}</td>
                              <td>
                                <span className="pill">{entry.status}</span>
                              </td>
                              <td>
                                {entry.status === 'SCHEDULED' ? (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => handleMarkGiven(entry)}
                                  >
                                    Mark Given
                                  </button>
                                ) : (
                                  <span className="muted">
                                    {entry.administered_at
                                      ? new Date(entry.administered_at).toLocaleString()
                                      : '-'}
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {(selectedAdmission.status === 'ADMITTED' ||
                    selectedAdmission.status === 'CLINICALLY_DISCHARGED') && (
                    <form onSubmit={handleAddMarOrder}>
                      <div className="field-row">
                        <label>
                          Medication
                          <input
                            required
                            value={medicationName}
                            onChange={e => setMedicationName(e.target.value)}
                            placeholder="Ceftriaxone 1g"
                            disabled={busy}
                          />
                        </label>
                        <label>
                          Dose
                          <input
                            required
                            value={dose}
                            onChange={e => setDose(e.target.value)}
                            placeholder="1 g"
                            disabled={busy}
                          />
                        </label>
                      </div>
                      <div className="field-row">
                        <label>
                          Route
                          <input
                            required
                            value={route}
                            onChange={e => setRoute(e.target.value)}
                            placeholder="IV"
                            disabled={busy}
                          />
                        </label>
                        <label>
                          Scheduled at
                          <input
                            type="datetime-local"
                            required
                            value={scheduledAt}
                            onChange={e => setScheduledAt(e.target.value)}
                            disabled={busy}
                          />
                        </label>
                      </div>
                      <label>
                        Notes <span>(optional)</span>
                        <input
                          value={marNotes}
                          onChange={e => setMarNotes(e.target.value)}
                          placeholder="Slow infusion over 30 min"
                          disabled={busy}
                        />
                      </label>
                      <button type="submit" disabled={busy}>
                        Add MAR order
                      </button>
                    </form>
                  )}
                </div>
              )}
            </section>
          </div>

          <div style={{ display: 'grid', gap: '1.4rem', alignContent: 'start' }}>
            {selectedAdmission.status === 'ADMITTED' && (
              <section className="card">
                <div className="card-title">
                  <h2>Bed transfer</h2>
                  <span className="pill">
                    {selectedAdmission.ward_code} · {selectedAdmission.bed_code}
                  </span>
                </div>
                <p className="muted">Move patient to an available bed while preserving stay billing segments.</p>
                {availableBeds.length === 0 ? (
                  <p className="empty">No available beds for transfer.</p>
                ) : (
                  <form onSubmit={handleTransferBed}>
                    <label>
                      Target bed
                      <select
                        value={targetBedId}
                        onChange={e => setTargetBedId(e.target.value)}
                        disabled={busy}
                      >
                        {availableBeds.map(bed => (
                          <option key={bed.id} value={bed.id}>
                            {bed.ward_code} · {bed.bed_code} ({bed.ward_type})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Reason <span>(optional)</span>
                      <input
                        value={transferReason}
                        onChange={e => setTransferReason(e.target.value)}
                        placeholder="Step-down from ICU to ward"
                        disabled={busy}
                      />
                    </label>
                    <button type="submit" disabled={busy || !targetBedId}>
                      Transfer bed
                    </button>
                  </form>
                )}
              </section>
            )}

            {selectedAdmission.status === 'ADMITTED' && isDoctor && (
              <section className="card">
                <div className="card-title">
                  <h2>Clinical discharge</h2>
                  <span className="pill">v{selectedAdmission.version}</span>
                </div>
                <p className="muted">
                  Authorize clinical discharge with a structured summary. Open ward indents must be cleared first.
                </p>
                <form onSubmit={handleClinicalDischarge}>
                  <label>
                    Final diagnosis
                    <input
                      required
                      value={finalDiagnosis}
                      onChange={e => setFinalDiagnosis(e.target.value)}
                      placeholder="Community-acquired pneumonia, resolved"
                      disabled={busy}
                    />
                  </label>
                  <label>
                    Hospital course
                    <textarea
                      rows={3}
                      required
                      value={hospitalCourse}
                      onChange={e => setHospitalCourse(e.target.value)}
                      placeholder="Summary of clinical progress, investigations, and response"
                      disabled={busy}
                    />
                  </label>
                  <label>
                    Discharge advice
                    <textarea
                      rows={3}
                      required
                      value={dischargeAdvice}
                      onChange={e => setDischargeAdvice(e.target.value)}
                      placeholder="Oral medications, warning signs, and activity advice"
                      disabled={busy}
                    />
                  </label>
                  <label>
                    Follow-up date <span>(optional)</span>
                    <input
                      type="date"
                      value={followUpDate}
                      onChange={e => setFollowUpDate(e.target.value)}
                      disabled={busy}
                    />
                  </label>
                  <button type="submit" disabled={busy}>
                    Clinical discharge
                  </button>
                </form>
              </section>
            )}

            {selectedAdmission.discharge_summary && (
              <section className="card">
                <div className="card-title">
                  <h2>Discharge summary</h2>
                  <span className="pill">{selectedAdmission.status}</span>
                </div>
                <p>
                  <strong>Final diagnosis:</strong> {selectedAdmission.discharge_summary.final_diagnosis}
                </p>
                <p>
                  <strong>Hospital course:</strong> {selectedAdmission.discharge_summary.hospital_course}
                </p>
                <p>
                  <strong>Discharge advice:</strong> {selectedAdmission.discharge_summary.discharge_advice}
                </p>
                {selectedAdmission.discharge_summary.follow_up_date && (
                  <p>
                    <strong>Follow-up date:</strong> {selectedAdmission.discharge_summary.follow_up_date}
                  </p>
                )}
              </section>
            )}
          </div>
        </div>
      )}
    </>
  );
}

export function IpdRoundsView() {
  const action = usePortalAction();

  return (
    <PortalShell
      portal="doctor"
      caption="Doctor portal"
      title="IPD Rounds"
      subtitle="Manage inpatient bed transfers, medication administration records, and clinical discharge."
      nav={DOCTOR_NAV}
      defaultEmail={DOCTOR_DEFAULT_EMAIL}
      error={action.error}
      notice={action.notice}
    >
      <IpdRoundsContent action={action} />
    </PortalShell>
  );
}
