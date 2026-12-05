'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { apiRequest } from '../../shared/api';
import { useClinicAuth } from '../../shared/auth';
import { appendUniqueById, type ListPageMetadata } from '../../shared/list-pagination';
import { PaginationBar } from '../../shared/PaginationBar';
import { PortalShell } from '../../shared/PortalShell';
import type { Appointment, Doctor, Patient, Visit } from '../../shared/types';
import { usePortalAction } from '../../shared/useAction';
import {
  formatIstDateTime,
  RECEPTION_DEFAULT_EMAIL,
  RECEPTION_NAV,
} from './ReceptionNav';

interface CheckInResponse {
  id: string;
  token_no: number;
  state: string;
}

export function QueueView() {
  const { token } = useClinicAuth();
  const { busy, error, notice, setError, setNotice, run, getKey, dropKey } = usePortalAction();

  const [patients, setPatients] = useState<Patient[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [visits, setVisits] = useState<Visit[]>([]);
  const [visitsPage, setVisitsPage] = useState<ListPageMetadata | undefined>(undefined);

  const [patientId, setPatientId] = useState('');
  const [appointmentId, setAppointmentId] = useState('');
  const [doctorId, setDoctorId] = useState('');
  const [filterQ, setFilterQ] = useState('');
  const [filterState, setFilterState] = useState('');
  const [filterDoctorId, setFilterDoctorId] = useState('');
  const [reassignDraft, setReassignDraft] = useState<Record<string, string>>({});

  const loadVisits = useCallback(
    async (offset = 0, append = false, qVal = filterQ, stateVal = filterState, docVal = filterDoctorId) => {
      if (!token) return;
      let meta: ListPageMetadata | undefined;
      const params = new URLSearchParams({ limit: '100', offset: String(offset) });
      if (qVal.trim()) params.set('q', qVal.trim());
      if (stateVal) params.set('state', stateVal);
      if (docVal) params.set('doctor_id', docVal);
      const items = await apiRequest<Visit[]>(`/visits?${params.toString()}`, token, {
        onPage: nextMeta => {
          meta = nextMeta;
        },
      });
      setVisitsPage(meta);
      setVisits(prev => (append ? appendUniqueById(prev, items) : items));
    },
    [token, filterQ, filterState, filterDoctorId],
  );

  useEffect(() => {
    if (!token) return;
    void Promise.all([
      apiRequest<Patient[]>('/patients?limit=200&offset=0', token),
      apiRequest<Appointment[]>('/appointments?limit=100&offset=0', token),
      apiRequest<Doctor[]>('/doctors', token),
      loadVisits(0, false),
    ])
      .then(([patientRows, appointmentRows, doctorRows]) => {
        setPatients(patientRows);
        setAppointments(appointmentRows);
        setDoctors(doctorRows);
        if (patientRows.length > 0) setPatientId(prev => prev || patientRows[0].id);
      })
      .catch(e => {
        setError(e instanceof Error ? e.message : 'Failed to load OPD queue');
      });
  }, [token, loadVisits, setError]);

  useEffect(() => {
    if (!token) return;
    const timer = window.setInterval(() => {
      void loadVisits(0, false).catch(() => undefined);
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [token, loadVisits]);

  function handleReassign(visit: Visit) {
    const nextDoctorId = reassignDraft[visit.id] || visit.doctor_id || doctors[0]?.id || '';
    if (!nextDoctorId) {
      setError('Select a doctor to assign.');
      return;
    }
    void run(async () => {
      const body = { expected_version: visit.version, doctor_id: nextDoctorId };
      await apiRequest<Visit>(`/visits/${visit.id}/reassign`, token, {
        body,
        idempotencyKey: getKey({ action: 'reassign', visitId: visit.id, ...body }),
      });
      dropKey({ action: 'reassign', visitId: visit.id, ...body });
      await loadVisits(0, false);
      setNotice(`Assigned Token #${visit.token_no} (${visit.patient_name}) to selected doctor.`);
    });
  }

  function handleCheckIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      if (!patientId) throw new Error('Select a patient to check in.');
      const body: Record<string, unknown> = {
        patient_id: patientId,
        ...(appointmentId ? { appointment_id: appointmentId } : {}),
        ...(doctorId ? { assigned_doctor_id: doctorId } : {}),
      };
      const created = await apiRequest<CheckInResponse>('/visits/check-in', token, {
        body,
        idempotencyKey: getKey(body),
      });
      dropKey(body);
      setAppointmentId('');
      await loadVisits(0, false);
      setNotice(`Checked in — Token #${created.token_no} (${created.state.replace('_', ' ')}).`);
    });
  }

  function handleTransition(visit: Visit, targetState: 'WAITING_DOCTOR' | 'NO_SHOW') {
    void run(async () => {
      const body = { expected_version: visit.version, target_state: targetState };
      await apiRequest<Visit>(`/visits/${visit.id}/transitions`, token, {
        body,
        idempotencyKey: getKey({ visitId: visit.id, ...body }),
      });
      dropKey({ visitId: visit.id, ...body });
      await loadVisits(0, false);
      setNotice(
        targetState === 'WAITING_DOCTOR'
          ? `Token #${visit.token_no} (${visit.patient_name}) sent to doctor queue.`
          : `Token #${visit.token_no} (${visit.patient_name}) marked NO_SHOW.`,
      );
    });
  }

  const checkedInCount = visits.filter(v => v.state === 'CHECKED_IN').length;
  const waitingCount = visits.filter(v => v.state === 'WAITING_DOCTOR' || v.state === 'IN_CONSULT').length;
  const completedCount = visits.filter(v => v.state === 'COMPLETED').length;

  return (
    <PortalShell
      portal="reception"
      caption="RECEPTION & DESK"
      title="OPD Queue"
      subtitle="Check in walk-in or scheduled patients, assign tokens, and dispatch to doctors."
      nav={RECEPTION_NAV}
      defaultEmail={RECEPTION_DEFAULT_EMAIL}
      error={error}
      notice={notice}
    >
      <section className="stats" aria-label="Queue snapshot">
        <div>
          <strong>{checkedInCount}</strong>
          <span>Checked in</span>
        </div>
        <div>
          <strong>{waitingCount}</strong>
          <span>Waiting / In consult</span>
        </div>
        <div>
          <strong>{completedCount}</strong>
          <span>Completed today</span>
        </div>
      </section>

      <section className="card">
        <div className="card-title">
          <h2>Check in patient</h2>
          <span className="pill">TOKEN QUEUE</span>
        </div>
        <p className="muted">Optionally link a booked appointment and assign a doctor at check-in.</p>
        <form onSubmit={handleCheckIn}>
          <div className="field-row">
            <label>
              Patient
              <select
                name="patient"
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
              Appointment <span>(optional)</span>
              <select
                name="appointment"
                value={appointmentId}
                onChange={e => setAppointmentId(e.target.value)}
              >
                <option value="">Walk-in / no appointment</option>
                {appointments
                  .filter(a => a.status === 'BOOKED')
                  .map(a => (
                    <option key={a.id} value={a.id}>
                      {a.patient_name} · {a.doctor_name} · {formatIstDateTime(a.starts_at)}
                    </option>
                  ))}
              </select>
            </label>
          </div>
          <label>
            Doctor <span>(optional)</span>
            <select name="doctor" value={doctorId} onChange={e => setDoctorId(e.target.value)}>
              <option value="">Assign later (CHECKED_IN)</option>
              {doctors.map(d => (
                <option key={d.id} value={d.id}>
                  {d.display_name}
                </option>
              ))}
            </select>
          </label>
          <div>
            <button type="submit" disabled={busy}>
              Check in
            </button>
          </div>
        </form>
      </section>

      <section className="card bookings">
        <div className="card-title">
          <h2>Today&apos;s visits</h2>
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
            <span className="pill">{visitsPage?.total ?? visits.length}</span>
            <button type="button" className="secondary" disabled={busy} onClick={() => void loadVisits(0, false)}>
              Refresh
            </button>
          </div>
        </div>
        <div className="field-row" style={{ marginBottom: '0.75rem' }}>
          <label>
            Search queue
            <input
              value={filterQ}
              onChange={e => setFilterQ(e.target.value)}
              placeholder="Patient name or UHID"
              maxLength={80}
            />
          </label>
          <label>
            State
            <select
              value={filterState}
              onChange={e => {
                const next = e.target.value;
                setFilterState(next);
                void loadVisits(0, false, filterQ, next, filterDoctorId);
              }}
            >
              <option value="">All states</option>
              <option value="CHECKED_IN">CHECKED_IN</option>
              <option value="WAITING_DOCTOR">WAITING_DOCTOR</option>
              <option value="IN_CONSULT">IN_CONSULT</option>
              <option value="COMPLETED">COMPLETED</option>
              <option value="NO_SHOW">NO_SHOW</option>
            </select>
          </label>
          <label>
            Doctor
            <select
              value={filterDoctorId}
              onChange={e => {
                const next = e.target.value;
                setFilterDoctorId(next);
                void loadVisits(0, false, filterQ, filterState, next);
              }}
            >
              <option value="">All doctors</option>
              {doctors.map(d => (
                <option key={d.id} value={d.id}>
                  {d.display_name}
                </option>
              ))}
            </select>
          </label>
          <div style={{ display: 'flex', alignItems: 'flex-end' }}>
            <button type="button" className="secondary" disabled={busy} onClick={() => void loadVisits(0, false)}>
              Filter
            </button>
          </div>
        </div>
        {visits.length === 0 ? (
          <p className="empty">No visits checked in today.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Token</th>
                  <th>Type</th>
                  <th>Patient</th>
                  <th>UHID</th>
                  <th>Doctor</th>
                  <th>State</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {visits.map(visit => {
                  const canNoShow = visit.state === 'CHECKED_IN' || visit.state === 'WAITING_DOCTOR';
                  const canReassign = visit.state !== 'COMPLETED' && visit.state !== 'NO_SHOW';
                  return (
                    <tr key={visit.id}>
                      <td className="reference">#{visit.token_no}</td>
                      <td>
                        <span className="pill">{visit.appointment_id ? 'BOOKED' : 'WALK-IN'}</span>
                      </td>
                      <td>{visit.patient_name}</td>
                      <td className="reference">{visit.uhid}</td>
                      <td>{visit.doctor_name ?? 'Unassigned'}</td>
                      <td>
                        <span className="pill">{visit.state.replace('_', ' ')}</span>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
                          {visit.state === 'CHECKED_IN' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleTransition(visit, 'WAITING_DOCTOR')}
                            >
                              Send to doctor
                            </button>
                          )}
                          {canReassign && doctors.length > 0 && (
                            <>
                              <select
                                aria-label={`Assign doctor for Token #${visit.token_no}`}
                                value={reassignDraft[visit.id] ?? visit.doctor_id ?? ''}
                                onChange={e => setReassignDraft(prev => ({ ...prev, [visit.id]: e.target.value }))}
                                style={{ width: 'auto', minWidth: '140px' }}
                              >
                                <option value="">Select doctor…</option>
                                {doctors.map(d => (
                                  <option key={d.id} value={d.id}>
                                    {d.display_name}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                className="secondary"
                                disabled={busy || !(reassignDraft[visit.id] ?? visit.doctor_id)}
                                onClick={() => handleReassign(visit)}
                              >
                                {visit.doctor_id ? 'Reassign' : 'Assign'}
                              </button>
                            </>
                          )}
                          {canNoShow && (
                            <button
                              type="button"
                              className="secondary"
                              disabled={busy}
                              onClick={() => handleTransition(visit, 'NO_SHOW')}
                            >
                              No show
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <PaginationBar
          page={visitsPage}
          label="visits"
          count={visits.length}
          busy={busy}
          onLoadMore={() => {
            void run(async () => {
              await loadVisits(visits.length, true);
            });
          }}
        />
      </section>
    </PortalShell>
  );
}
