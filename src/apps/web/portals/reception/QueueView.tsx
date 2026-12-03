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

  const loadVisits = useCallback(
    async (offset = 0, append = false) => {
      if (!token) return;
      let meta: ListPageMetadata | undefined;
      const items = await apiRequest<Visit[]>(`/visits?limit=100&offset=${offset}`, token, {
        onPage: nextMeta => {
          meta = nextMeta;
        },
      });
      setVisitsPage(meta);
      setVisits(prev => (append ? appendUniqueById(prev, items) : items));
    },
    [token],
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
          <span className="pill">{visitsPage?.total ?? visits.length}</span>
        </div>
        {visits.length === 0 ? (
          <p className="empty">No visits checked in today.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Token</th>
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
                  return (
                    <tr key={visit.id}>
                      <td className="reference">#{visit.token_no}</td>
                      <td>{visit.patient_name}</td>
                      <td className="reference">{visit.uhid}</td>
                      <td>{visit.doctor_name ?? 'Unassigned'}</td>
                      <td>
                        <span className="pill">{visit.state.replace('_', ' ')}</span>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                          {visit.state === 'CHECKED_IN' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleTransition(visit, 'WAITING_DOCTOR')}
                            >
                              Send to doctor
                            </button>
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
