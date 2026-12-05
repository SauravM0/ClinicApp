'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { apiRequest } from '../../shared/api';
import { useClinicAuth } from '../../shared/auth';
import { appendUniqueById, type ListPageMetadata } from '../../shared/list-pagination';
import { PaginationBar } from '../../shared/PaginationBar';
import { PortalShell } from '../../shared/PortalShell';
import type { Appointment, Doctor, Patient } from '../../shared/types';
import { usePortalAction } from '../../shared/useAction';
import {
  formatIstDateTime,
  RECEPTION_DEFAULT_EMAIL,
  RECEPTION_NAV,
  toIsoOffset,
} from './ReceptionNav';

export function AppointmentsView() {
  const { token } = useClinicAuth();
  const { busy, error, notice, setError, setNotice, run, getKey, dropKey } = usePortalAction();

  const [patients, setPatients] = useState<Patient[]>([]);
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [appointmentsPage, setAppointmentsPage] = useState<ListPageMetadata | undefined>(undefined);

  const [patientId, setPatientId] = useState('');
  const [doctorId, setDoctorId] = useState('');
  const [start, setStart] = useState('');
  const [duration, setDuration] = useState('15');
  const [filterDoctorId, setFilterDoctorId] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [rescheduleTarget, setRescheduleTarget] = useState<Appointment | null>(null);
  const [rescheduleStart, setRescheduleStart] = useState('');
  const [rescheduleDuration, setRescheduleDuration] = useState('15');
  const [rescheduleDoctorId, setRescheduleDoctorId] = useState('');

  const loadAppointments = useCallback(
    async (offset = 0, append = false, fDoc = filterDoctorId, fStatus = filterStatus) => {
      if (!token) return;
      let meta: ListPageMetadata | undefined;
      const params = new URLSearchParams({ limit: '100', offset: String(offset) });
      if (fDoc) params.set('doctor_id', fDoc);
      if (fStatus) params.set('status', fStatus);
      const items = await apiRequest<Appointment[]>(
        `/appointments?${params.toString()}`,
        token,
        {
          onPage: nextMeta => {
            meta = nextMeta;
          },
        },
      );
      setAppointmentsPage(meta);
      setAppointments(prev => (append ? appendUniqueById(prev, items) : items));
    },
    [token, filterDoctorId, filterStatus],
  );

  useEffect(() => {
    if (!token) return;
    void Promise.all([
      apiRequest<Patient[]>('/patients?limit=200&offset=0', token),
      apiRequest<Doctor[]>('/doctors', token),
      loadAppointments(0, false),
    ])
      .then(([patientRows, doctorRows]) => {
        setPatients(patientRows);
        setDoctors(doctorRows);
        if (patientRows.length > 0) setPatientId(prev => prev || patientRows[0].id);
        if (doctorRows.length > 0) setDoctorId(prev => prev || doctorRows[0].id);
      })
      .catch(e => {
        setError(e instanceof Error ? e.message : 'Failed to load appointments');
      });
  }, [token, loadAppointments, setError]);

  function handleBook(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      if (!patientId || !doctorId) throw new Error('Select both a patient and a doctor.');
      const durationMinutes = Number(duration);
      if (!Number.isInteger(durationMinutes) || durationMinutes <= 0 || durationMinutes > 480) {
        throw new Error('Duration must be between 1 and 480 minutes.');
      }
      const startsAt = toIsoOffset(start);
      const endsAt = new Date(Date.parse(startsAt) + durationMinutes * 60_000).toISOString();
      const body = { patientId, doctorId, startsAt, endsAt };
      await apiRequest<Appointment>('/appointments', token, {
        body,
        idempotencyKey: getKey(body),
      });
      dropKey(body);
      await loadAppointments(0, false);
      setNotice('Appointment confirmed.');
    });
  }

  function handleReschedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!rescheduleTarget) return;
    void run(async () => {
      const durationMinutes = Number(rescheduleDuration);
      if (!Number.isInteger(durationMinutes) || durationMinutes <= 0 || durationMinutes > 480) {
        throw new Error('Duration must be between 1 and 480 minutes.');
      }
      const startsAt = toIsoOffset(rescheduleStart);
      const endsAt = new Date(Date.parse(startsAt) + durationMinutes * 60_000).toISOString();
      const body = {
        ...(rescheduleDoctorId ? { doctorId: rescheduleDoctorId } : {}),
        startsAt,
        endsAt,
      };
      await apiRequest<Appointment>(`/appointments/${rescheduleTarget.id}/reschedule`, token, {
        body,
        idempotencyKey: getKey({ id: rescheduleTarget.id, ...body }),
      });
      dropKey({ id: rescheduleTarget.id, ...body });
      setRescheduleTarget(null);
      await loadAppointments(0, false);
      setNotice('Appointment rescheduled.');
    });
  }

  function handleCancel(appt: Appointment) {
    void run(async () => {
      const body = { id: appt.id };
      await apiRequest<Appointment>(`/appointments/${appt.id}/cancel`, token, {
        body: {},
        idempotencyKey: getKey({ action: 'cancel', ...body }),
      });
      dropKey({ action: 'cancel', ...body });
      await loadAppointments(0, false);
      setNotice(`Cancelled appointment for ${appt.patient_name}.`);
    });
  }

  return (
    <PortalShell
      portal="reception"
      caption="RECEPTION & DESK"
      title="Appointments"
      subtitle="Book doctor consultation slots and review scheduled branch appointments."
      nav={RECEPTION_NAV}
      defaultEmail={RECEPTION_DEFAULT_EMAIL}
      error={error}
      notice={notice}
    >
      <section className="card">
        <div className="card-title">
          <h2>Book appointment</h2>
          <span className="pill">SLOT BOOKING</span>
        </div>
        <p className="muted">Select a registered patient, doctor, start time, and slot duration.</p>
        <form onSubmit={handleBook}>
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
              Doctor
              <select
                name="doctor"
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
          <div className="field-row">
            <label>
              Start time
              <input
                name="start"
                type="datetime-local"
                step="1"
                value={start}
                onChange={e => setStart(e.target.value)}
                required
              />
            </label>
            <label>
              Duration (minutes)
              <input
                name="duration"
                type="number"
                min={5}
                max={480}
                value={duration}
                onChange={e => setDuration(e.target.value)}
                required
              />
            </label>
          </div>
          <div>
            <button type="submit" disabled={busy}>
              Confirm appointment
            </button>
          </div>
        </form>
      </section>

      <section className="card bookings">
        <div className="card-title">
          <h2>Scheduled appointments</h2>
          <span className="pill">{appointmentsPage?.total ?? appointments.length}</span>
        </div>
        <div className="field-row" style={{ marginBottom: '0.75rem' }}>
          <label>
            Filter by doctor
            <select
              value={filterDoctorId}
              onChange={e => {
                const next = e.target.value;
                setFilterDoctorId(next);
                void run(async () => {
                  await loadAppointments(0, false, next, filterStatus);
                });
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
          <label>
            Filter by status
            <select
              value={filterStatus}
              onChange={e => {
                const next = e.target.value;
                setFilterStatus(next);
                void run(async () => {
                  await loadAppointments(0, false, filterDoctorId, next);
                });
              }}
            >
              <option value="">All statuses</option>
              <option value="BOOKED">BOOKED</option>
              <option value="CANCELLED">CANCELLED</option>
            </select>
          </label>
        </div>
        {appointments.length === 0 ? (
          <p className="empty">No appointments scheduled yet.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Patient</th>
                  <th>Doctor</th>
                  <th>Start</th>
                  <th>End</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {appointments.map(appt => (
                  <tr key={appt.id}>
                    <td>{appt.patient_name}</td>
                    <td>{appt.doctor_name}</td>
                    <td>{formatIstDateTime(appt.starts_at)}</td>
                    <td>{formatIstDateTime(appt.ends_at)}</td>
                    <td>
                      <span className="pill">{appt.status}</span>
                    </td>
                    <td>
                      {appt.status === 'BOOKED' ? (
                        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="secondary"
                            disabled={busy}
                            onClick={() => {
                              setRescheduleTarget(appt);
                              setRescheduleDoctorId(appt.doctor_id ?? doctorId);
                              setRescheduleStart('');
                            }}
                          >
                            Reschedule
                          </button>
                          <button
                            type="button"
                            className="secondary"
                            disabled={busy}
                            onClick={() => handleCancel(appt)}
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {rescheduleTarget && (
          <form onSubmit={handleReschedule} style={{ marginTop: '1rem', borderTop: '1px solid #e2e8f0', paddingTop: '1rem' }}>
            <h3>Reschedule: {rescheduleTarget.patient_name}</h3>
            <div className="field-row">
              <label>
                Doctor
                <select value={rescheduleDoctorId} onChange={e => setRescheduleDoctorId(e.target.value)} required>
                  {doctors.map(d => (
                    <option key={d.id} value={d.id}>
                      {d.display_name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                New start time
                <input
                  type="datetime-local"
                  step="1"
                  value={rescheduleStart}
                  onChange={e => setRescheduleStart(e.target.value)}
                  required
                />
              </label>
              <label>
                Duration (minutes)
                <input
                  type="number"
                  min={5}
                  max={480}
                  value={rescheduleDuration}
                  onChange={e => setRescheduleDuration(e.target.value)}
                  required
                />
              </label>
            </div>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <button type="submit" disabled={busy}>
                Save new slot
              </button>
              <button type="button" className="secondary" onClick={() => setRescheduleTarget(null)}>
                Dismiss
              </button>
            </div>
          </form>
        )}
        <PaginationBar
          page={appointmentsPage}
          label="appointments"
          count={appointments.length}
          busy={busy}
          onLoadMore={() => {
            void run(async () => {
              await loadAppointments(appointments.length, true);
            });
          }}
        />
      </section>
    </PortalShell>
  );
}
