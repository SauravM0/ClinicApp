'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { apiRequest, downloadApiBlob } from '../../shared/api';
import { StatusPill } from '../../shared/StatusPill';

const PATIENT_TOKEN_KEY = 'clinic_patient_session_token';

interface PatientProfile {
  id: string;
  uhid: string;
  name: string;
  dob: string | null;
  gender: string;
  relationship: string;
  guardian_verified: boolean;
}

interface PatientAppointment {
  id: string;
  starts_at: string;
  ends_at: string;
  status: string;
  doctor_name: string;
  branch_name: string;
  branch_code: string;
}

interface PatientPrescription {
  document_id: string;
  visit_id: string;
  service_date: string;
  token_no: number;
  version: number;
  signed_at: string;
  doctor_name: string;
  doctor_reg_no: string | null;
  assessment: string | null;
  medications: { display_name?: string; dose?: string; route?: string; frequency?: string; duration?: string }[];
}

interface PatientLabReport {
  id: string;
  test_code: string;
  test_name: string;
  status: string;
  result_value: number | null;
  result_text: string | null;
  unit: string;
  ref_range_text: string | null;
  range_flag: string | null;
  is_critical: boolean;
  verified_at: string;
  verified_by_name: string | null;
}

interface ConsentRow {
  id: string;
  purpose: 'ABDM_M2' | 'RX_DELIVERY' | 'APPOINTMENT_REMINDER';
  channel: 'ABDM' | 'WHATSAPP';
  language: 'en' | 'hi' | 'mr';
  active: boolean;
  consent_artefact_id: string | null;
  created_at: string;
}

export function PatientPortalView() {
  const [token, setToken] = useState('');
  const [profiles, setProfiles] = useState<PatientProfile[]>([]);
  const [activePatientId, setActivePatientId] = useState('');
  const [appointments, setAppointments] = useState<PatientAppointment[]>([]);
  const [prescriptions, setPrescriptions] = useState<PatientPrescription[]>([]);
  const [labReports, setLabReports] = useState<PatientLabReport[]>([]);
  const [consents, setConsents] = useState<ConsentRow[]>([]);

  const [uhid, setUhid] = useState('');
  const [phone, setPhone] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [devOtpHint, setDevOtpHint] = useState('');
  const [otp, setOtp] = useState('');
  const [abhaInput, setAbhaInput] = useState('');

  const [prefLanguage, setPrefLanguage] = useState<'en' | 'hi' | 'mr'>('en');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadPortalData = useCallback(async (sessionToken: string) => {
    const [profileRows, apptRows, rxRows, labRows, consentRows] = await Promise.all([
      apiRequest<PatientProfile[]>('/patient/profiles', sessionToken),
      apiRequest<PatientAppointment[]>('/patient/appointments', sessionToken),
      apiRequest<PatientPrescription[]>('/patient/prescriptions', sessionToken),
      apiRequest<PatientLabReport[]>('/patient/lab-reports', sessionToken),
      apiRequest<ConsentRow[]>('/patient/consents', sessionToken),
    ]);
    setProfiles(profileRows);
    setActivePatientId(cur => (cur && profileRows.some(p => p.id === cur) ? cur : profileRows[0]?.id ?? ''));
    setAppointments(apptRows);
    setPrescriptions(rxRows);
    setLabReports(labRows);
    setConsents(consentRows);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const stored = window.sessionStorage.getItem(PATIENT_TOKEN_KEY) ?? '';
    if (!stored) return;
    setToken(stored);
    void loadPortalData(stored).catch(() => {
      window.sessionStorage.removeItem(PATIENT_TOKEN_KEY);
      setToken('');
    });
  }, [loadPortalData]);

  async function handleRequestOtp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiRequest<{ id: string; dev_otp?: string }>('/patient/auth/otp/request', '', {
        body: { uhid: uhid.trim(), phone: phone.trim() },
      });
      setChallengeId(res.id);
      setDevOtpHint(res.dev_otp ?? '');
      if (res.dev_otp) setOtp(res.dev_otp);
      setNotice('OTP challenge created. Verify within 10 minutes.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to send OTP');
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyOtp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiRequest<{ token: string; patients: PatientProfile[] }>('/patient/auth/otp/verify', '', {
        body: { challenge_id: challengeId, otp: otp.trim() },
      });
      window.sessionStorage.setItem(PATIENT_TOKEN_KEY, res.token);
      setToken(res.token);
      setProfiles(res.patients);
      setActivePatientId(res.patients[0]?.id ?? '');
      await loadPortalData(res.token);
      setNotice('Signed in to Patient Portal.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'OTP verification failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleSwitchProfile(patientId: string) {
    if (!token) return;
    setBusy(true);
    setError('');
    try {
      await apiRequest('/patient/context', token, { body: { patient_id: patientId } });
      setActivePatientId(patientId);
      await loadPortalData(token);
      setNotice('Switched patient profile.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to switch profile');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleConsent(
    purpose: 'ABDM_M2' | 'RX_DELIVERY' | 'APPOINTMENT_REMINDER',
    channel: 'ABDM' | 'WHATSAPP',
    active: boolean,
  ) {
    if (!token) return;
    setBusy(true);
    setError('');
    try {
      await apiRequest('/patient/consents', token, {
        body: {
          purpose,
          channel,
          language: prefLanguage,
          active,
          ...(purpose === 'ABDM_M2' && active ? { consent_artefact_id: `portal-${Date.now()}` } : {}),
        },
      });
      await loadPortalData(token);
      setNotice(`Updated ${purpose} preference (${active ? 'Opted in' : 'Withdrawn'}).`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to update consent');
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyAbha(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) return;
    setBusy(true);
    setError('');
    try {
      await apiRequest('/patient/abha/verify', token, { body: { abha_number: abhaInput.trim() } });
      setAbhaInput('');
      setNotice('ABHA number verified in local sandbox.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'ABHA verification failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleLogout() {
    setBusy(true);
    try {
      if (token) await apiRequest('/patient/auth/logout', token, { body: {} }).catch(() => undefined);
    } finally {
      window.sessionStorage.removeItem(PATIENT_TOKEN_KEY);
      setToken('');
      setChallengeId('');
      setDevOtpHint('');
      setOtp('');
      setBusy(false);
    }
  }

  if (!token) {
    return (
      <main className="login-shell">
        <section className="intro">
          <div className="brand">
            <span className="brand-mark">+</span> clinic<span className="brand-suffix">patient</span>
          </div>
          <p className="eyebrow">PATIENT PORTAL · OTP SIGN-IN</p>
          <h1>Your visits, prescriptions &amp; lab reports.</h1>
          <p className="intro-copy">
            Sign in with your clinic UHID and registered phone number to view appointments, download signed prescriptions and lab reports, and manage DPDP consent preferences.
          </p>
          <div style={{ marginTop: '1rem' }}>
            <Link href="/" className="btn-link">
              Staff Workspace Login
            </Link>
          </div>
        </section>

        <section className="signin">
          <div className="demo-tag">SANDBOX OTP AUTHENTICATION</div>
          <h2>Patient Sign-In</h2>
          {!challengeId ? (
            <form onSubmit={e => void handleRequestOtp(e)}>
              <label>
                UHID
                <input
                  name="uhid"
                  value={uhid}
                  onChange={e => setUhid(e.target.value)}
                  placeholder="ALPHA-26-0000001"
                  required
                />
              </label>
              <label>
                Registered Phone
                <input
                  name="phone"
                  value={phone}
                  onChange={e => setPhone(e.target.value)}
                  placeholder="+919876543210"
                  required
                />
              </label>
              <button type="submit" disabled={busy}>
                {busy ? 'Sending OTP…' : 'Request OTP'}
              </button>
            </form>
          ) : (
            <form onSubmit={e => void handleVerifyOtp(e)}>
              {devOtpHint && (
                <p className="notice">
                  Sandbox Dev OTP: <strong>{devOtpHint}</strong>
                </p>
              )}
              <label>
                6-digit OTP
                <input
                  name="otp"
                  value={otp}
                  onChange={e => setOtp(e.target.value)}
                  placeholder="123456"
                  maxLength={6}
                  required
                />
              </label>
              <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
                <button type="submit" disabled={busy}>
                  {busy ? 'Verifying…' : 'Verify & open portal'}
                </button>
                <button type="button" className="secondary" onClick={() => setChallengeId('')}>
                  Back
                </button>
              </div>
            </form>
          )}
          {error && <p role="alert" className="error">{error}</p>}
          {notice && !error && <p role="status" className="notice">{notice}</p>}
        </section>
      </main>
    );
  }

  const latestConsent = (purpose: ConsentRow['purpose']) => consents.find(c => c.purpose === purpose);
  const nowMs = Date.now();
  const upcomingAppointments = appointments.filter(a => a.status === 'BOOKED' && Date.parse(a.ends_at) >= nowMs);
  const pastAppointments = appointments.filter(a => a.status !== 'BOOKED' || Date.parse(a.ends_at) < nowMs);
  const activeProfile = profiles.find(p => p.id === activePatientId) ?? profiles[0];

  return (
    <main id="main-workspace" className="workspace" style={{ maxWidth: '1120px', margin: '0 auto', padding: '1.5rem' }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem', marginBottom: '1.2rem' }}>
        <div>
          <p className="eyebrow">PATIENT PORTAL · {activeProfile?.uhid ?? ''}</p>
          <h1>{activeProfile?.name ?? 'Patient Portal'}</h1>
          <p className="muted">Appointments, signed e-Prescriptions, verified lab reports, and DPDP consent controls.</p>
        </div>
        <div style={{ display: 'flex', gap: '0.6rem', alignItems: 'center', flexWrap: 'wrap' }}>
          {profiles.length > 1 && (
            <select
              aria-label="Switch patient profile"
              value={activePatientId}
              onChange={e => void handleSwitchProfile(e.target.value)}
              disabled={busy}
            >
              {profiles.map(p => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.relationship})
                </option>
              ))}
            </select>
          )}
          <button type="button" className="secondary" disabled={busy} onClick={() => void handleLogout()}>
            Sign out
          </button>
        </div>
      </header>

      {error && <p role="alert" className="error">{error}</p>}
      {notice && <p role="status" className="notice">{notice}</p>}

      <div className="forms-grid">
        <section className="card">
          <div className="card-title">
            <h2>Upcoming appointments</h2>
            <span className="pill">{upcomingAppointments.length}</span>
          </div>
          {upcomingAppointments.length === 0 ? (
            <p className="empty">No upcoming appointments.</p>
          ) : (
            <ul>
              {upcomingAppointments.map(a => (
                <li key={a.id}>
                  <strong>{a.doctor_name}</strong> · {new Date(a.starts_at).toLocaleString()} · {a.branch_name}{' '}
                  <StatusPill value={a.status} />
                </li>
              ))}
            </ul>
          )}
          <h3 style={{ marginTop: '1rem' }}>Past / cancelled appointments ({pastAppointments.length})</h3>
          {pastAppointments.length === 0 ? (
            <p className="muted">No past appointments.</p>
          ) : (
            <ul>
              {pastAppointments.slice(0, 10).map(a => (
                <li key={a.id}>
                  {a.doctor_name} · {new Date(a.starts_at).toLocaleString()} · <StatusPill value={a.status} />
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card">
          <div className="card-title">
            <h2>Consent &amp; notification preferences</h2>
            <span className="pill">DPDP 2023</span>
          </div>
          <label>
            Preferred communication language
            <select value={prefLanguage} onChange={e => setPrefLanguage(e.target.value as 'en' | 'hi' | 'mr')}>
              <option value="en">English (en)</option>
              <option value="hi">Hindi (hi)</option>
              <option value="mr">Marathi (mr)</option>
            </select>
          </label>
          <div style={{ display: 'grid', gap: '0.6rem', marginTop: '0.75rem' }}>
            {(
              [
                ['RX_DELIVERY', 'WHATSAPP', 'WhatsApp Prescription Delivery'],
                ['APPOINTMENT_REMINDER', 'WHATSAPP', 'WhatsApp Appointment Reminders'],
                ['ABDM_M2', 'ABDM', 'ABDM Health Record Exchange'],
              ] as const
            ).map(([purpose, channel, label]) => {
              const cur = latestConsent(purpose);
              const isActive = Boolean(cur?.active);
              return (
                <div key={purpose} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                  <div>
                    <strong>{label}</strong>
                    <div className="muted">{isActive ? `Active (${cur?.language})` : 'Withdrawn / Not opted in'}</div>
                  </div>
                  <button
                    type="button"
                    className={isActive ? 'secondary' : ''}
                    disabled={busy}
                    onClick={() => void handleToggleConsent(purpose, channel, !isActive)}
                  >
                    {isActive ? 'Withdraw' : 'Opt in'}
                  </button>
                </div>
              );
            })}
          </div>
          <form onSubmit={e => void handleVerifyAbha(e)} style={{ marginTop: '1rem', borderTop: '1px solid #e2e8f0', paddingTop: '0.75rem' }}>
            <label>
              Link / Verify 14-digit ABHA (sandbox)
              <input value={abhaInput} onChange={e => setAbhaInput(e.target.value)} placeholder="14-digit ABHA number" maxLength={14} />
            </label>
            <button type="submit" className="secondary" disabled={busy || !/^\d{14}$/.test(abhaInput.trim())}>
              Verify ABHA
            </button>
          </form>
        </section>
      </div>

      <section className="card bookings">
        <div className="card-title">
          <h2>Signed Prescriptions</h2>
          <span className="pill">{prescriptions.length}</span>
        </div>
        {prescriptions.length === 0 ? (
          <p className="empty">No signed prescriptions available yet.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Doctor</th>
                  <th>Assessment &amp; Medicines</th>
                  <th>PDF</th>
                </tr>
              </thead>
              <tbody>
                {prescriptions.map(rx => (
                  <tr key={rx.document_id}>
                    <td>{rx.service_date} (Token #{rx.token_no})</td>
                    <td>{rx.doctor_name}{rx.doctor_reg_no ? ` · ${rx.doctor_reg_no}` : ''}</td>
                    <td>
                      {rx.assessment ?? 'Consultation'}
                      {rx.medications.length > 0 && ` · ${rx.medications.map(m => m.display_name).filter(Boolean).join(', ')}`}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="secondary"
                        disabled={busy}
                        onClick={() => {
                          void downloadApiBlob(
                            `/patient/prescriptions/${rx.document_id}/versions/${rx.version}/download`,
                            token,
                            `prescription-${rx.document_id}-v${rx.version}.pdf`,
                          );
                        }}
                      >
                        Download Rx PDF
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card bookings">
        <div className="card-title">
          <h2>Verified Lab Reports</h2>
          <span className="pill">{labReports.length}</span>
        </div>
        {labReports.length === 0 ? (
          <p className="empty">No verified lab reports available yet.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Test</th>
                  <th>Result</th>
                  <th>Reference</th>
                  <th>Flag</th>
                  <th>PDF</th>
                </tr>
              </thead>
              <tbody>
                {labReports.map(rep => (
                  <tr key={rep.id}>
                    <td><strong>{rep.test_name}</strong> ({rep.test_code})</td>
                    <td>{rep.result_value ?? rep.result_text ?? '—'} {rep.unit}</td>
                    <td>{rep.ref_range_text ?? '—'}</td>
                    <td>{rep.range_flag ? <StatusPill value={rep.range_flag} /> : <StatusPill value="VERIFIED" />}</td>
                    <td>
                      <button
                        type="button"
                        className="secondary"
                        disabled={busy}
                        onClick={() => {
                          void downloadApiBlob(
                            `/patient/lab-reports/${rep.id}/download`,
                            token,
                            `lab-report-${rep.id}.pdf`,
                          );
                        }}
                      >
                        Download Lab PDF
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
