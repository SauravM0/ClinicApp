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

  const loadAppointments = useCallback(
    async (offset = 0, append = false) => {
      if (!token) return;
      let meta: ListPageMetadata | undefined;
      const items = await apiRequest<Appointment[]>(
        `/appointments?limit=100&offset=${offset}`,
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
    [token],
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
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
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
