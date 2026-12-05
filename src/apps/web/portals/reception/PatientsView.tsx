'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { apiRequest } from '../../shared/api';
import { useClinicAuth } from '../../shared/auth';
import { appendUniqueById, type ListPageMetadata } from '../../shared/list-pagination';
import { PaginationBar } from '../../shared/PaginationBar';
import { PortalShell } from '../../shared/PortalShell';
import type { Patient } from '../../shared/types';
import { usePortalAction } from '../../shared/useAction';
import { RECEPTION_DEFAULT_EMAIL, RECEPTION_NAV } from './ReceptionNav';

interface DuplicateHint {
  id: string;
  uhid: string;
  name: string;
}

interface RegisterPatientResponse extends Patient {
  duplicate_hint?: DuplicateHint[];
}

export function PatientsView() {
  const { token } = useClinicAuth();
  const { busy, error, notice, setError, setNotice, run, getKey, dropKey } = usePortalAction();

  const [patients, setPatients] = useState<Patient[]>([]);
  const [patientsPage, setPatientsPage] = useState<ListPageMetadata | undefined>(undefined);
  const [searchInput, setSearchInput] = useState('');
  const [activeQuery, setActiveQuery] = useState('');

  const [name, setName] = useState('');
  const [dob, setDob] = useState('');
  const [dobPrecision, setDobPrecision] = useState<'EXACT' | 'MONTH_YEAR' | 'ESTIMATED_YEAR'>('EXACT');
  const [gender, setGender] = useState<'unknown' | 'male' | 'female' | 'other'>('unknown');
  const [phone, setPhone] = useState('');
  const [abha, setAbha] = useState('');
  const [temporary, setTemporary] = useState(false);

  const [selectedPatient, setSelectedPatient] = useState<Patient | null>(null);
  const [editName, setEditName] = useState('');
  const [editDob, setEditDob] = useState('');
  const [editGender, setEditGender] = useState<'unknown' | 'male' | 'female' | 'other'>('unknown');
  const [editPhone, setEditPhone] = useState('');
  const [editAbha, setEditAbha] = useState('');

  const loadPatients = useCallback(
    async (query: string, offset = 0, append = false) => {
      if (!token) return;
      const params = new URLSearchParams({ limit: '100', offset: String(offset) });
      if (query.trim()) params.set('q', query.trim());
      let meta: ListPageMetadata | undefined;
      const items = await apiRequest<Patient[]>(`/patients?${params.toString()}`, token, {
        onPage: nextMeta => {
          meta = nextMeta;
        },
      });
      setPatientsPage(meta);
      setPatients(prev => (append ? appendUniqueById(prev, items) : items));
    },
    [token],
  );

  useEffect(() => {
    if (!token) return;
    void loadPatients('', 0, false).catch(e => {
      setError(e instanceof Error ? e.message : 'Failed to load patients');
    });
  }, [token, loadPatients, setError]);

  function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const q = searchInput.trim();
    void run(async () => {
      setActiveQuery(q);
      await loadPatients(q, 0, false);
      setNotice(q ? `Filtered patients for "${q}".` : 'Showing all patients.');
    });
  }

  function handleClearSearch() {
    setSearchInput('');
    void run(async () => {
      setActiveQuery('');
      await loadPatients('', 0, false);
      setNotice('Search cleared.');
    });
  }

  function handleRegister(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedName = name.trim();
    const trimmedDob = dob.trim();
    const trimmedPhone = phone.trim();
    const trimmedAbha = abha.trim();

    const body: Record<string, unknown> = {
      name: trimmedName,
      gender,
      ...(trimmedDob ? { dob: trimmedDob, dob_precision: dobPrecision } : {}),
      ...(trimmedPhone ? { phone: trimmedPhone } : {}),
      ...(trimmedAbha ? { abha: trimmedAbha } : {}),
      ...(temporary ? { temporary: true } : {}),
    };

    void run(async () => {
      const created = await apiRequest<RegisterPatientResponse>('/patients', token, {
        body,
        idempotencyKey: getKey(body),
      });
      dropKey(body);
      setName('');
      setDob('');
      setDobPrecision('EXACT');
      setGender('unknown');
      setPhone('');
      setAbha('');
      setTemporary(false);
      await loadPatients(activeQuery, 0, false);
      const hints = created.duplicate_hint ?? [];
      if (hints.length > 0) {
        const hintSummary = hints.map(h => `${h.name} (${h.uhid})`).join(', ');
        setNotice(`Registered ${created.name} (${created.uhid}). Possible duplicate match: ${hintSummary}.`);
      } else {
        setNotice(`Registered ${created.name} (${created.uhid}).`);
      }
    });
  }

  function handleInspectPatient(patientId: string) {
    void run(async () => {
      const detail = await apiRequest<Patient>(`/patients/${patientId}`, token);
      setSelectedPatient(detail);
      setEditName(detail.name);
      setEditDob(detail.dob ?? '');
      setEditGender((detail.gender as 'unknown' | 'male' | 'female' | 'other') ?? 'unknown');
      setEditPhone(detail.phone ?? '');
      setEditAbha(detail.abha ?? '');
    });
  }

  function handleUpdatePatient(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedPatient) return;
    void run(async () => {
      const body: Record<string, unknown> = {
        name: editName.trim(),
        gender: editGender,
        dob: editDob.trim() ? editDob.trim() : null,
        dob_precision: editDob.trim() ? 'EXACT' : null,
        phone: editPhone.trim() ? editPhone.trim() : null,
        abha: editAbha.trim() ? editAbha.trim() : null,
      };
      const updated = await apiRequest<Patient>(`/patients/${selectedPatient.id}`, token, {
        method: 'PUT',
        body,
        idempotencyKey: getKey({ id: selectedPatient.id, ...body }),
      });
      dropKey({ id: selectedPatient.id, ...body });
      setSelectedPatient(updated);
      await loadPatients(activeQuery, 0, false);
      setNotice(`Updated demographics for ${updated.name} (${updated.uhid}).`);
    });
  }

  return (
    <PortalShell
      portal="reception"
      caption="RECEPTION & DESK"
      title="Patient registration & directory"
      subtitle="Register new patients with branch UHID, capture local ABHA numbers, and search existing records."
      nav={RECEPTION_NAV}
      defaultEmail={RECEPTION_DEFAULT_EMAIL}
      error={error}
      notice={notice}
    >
      <div className="forms-grid">
        <section className="card">
          <div className="card-title">
            <h2>Register patient</h2>
            <span className="pill">UHID</span>
          </div>
          <p className="muted">ABHA is local capture only; live ABDM verification is not connected.</p>
          <form onSubmit={handleRegister}>
            <label>
              Patient name
              <input
                name="name"
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="Full name"
                maxLength={160}
                required
              />
            </label>
            <div className="field-row">
              <label>
                Date of birth
                <input
                  name="dob"
                  type="date"
                  value={dob}
                  onChange={e => setDob(e.target.value)}
                />
              </label>
              <label>
                DOB precision
                <select
                  name="dob_precision"
                  value={dobPrecision}
                  onChange={e => setDobPrecision(e.target.value as 'EXACT' | 'MONTH_YEAR' | 'ESTIMATED_YEAR')}
                  disabled={!dob.trim()}
                >
                  <option value="EXACT">EXACT</option>
                  <option value="MONTH_YEAR">MONTH_YEAR</option>
                  <option value="ESTIMATED_YEAR">ESTIMATED_YEAR</option>
                </select>
              </label>
            </div>
            <div className="field-row">
              <label>
                Gender
                <select
                  name="gender"
                  value={gender}
                  onChange={e => setGender(e.target.value as 'unknown' | 'male' | 'female' | 'other')}
                >
                  <option value="unknown">unknown</option>
                  <option value="male">male</option>
                  <option value="female">female</option>
                  <option value="other">other</option>
                </select>
              </label>
              <label>
                Phone <span>(optional)</span>
                <input
                  name="phone"
                  value={phone}
                  onChange={e => setPhone(e.target.value)}
                  placeholder="+919876543210"
                  maxLength={16}
                />
              </label>
            </div>
            <label>
              ABHA <span>(14 digits, local capture only)</span>
              <input
                name="abha"
                value={abha}
                onChange={e => setAbha(e.target.value)}
                placeholder="14-digit ABHA number"
                maxLength={14}
              />
            </label>
            <label className="checkbox">
              <input
                type="checkbox"
                name="temporary"
                checked={temporary}
                onChange={e => setTemporary(e.target.checked)}
              />
              Temporary / emergency UHID (TMP-)
            </label>
            <button type="submit" disabled={busy}>
              Register patient
            </button>
          </form>
        </section>

        <section className="card">
          <div className="card-title">
            <h2>Search patients</h2>
            <span className="pill">DIRECTORY</span>
          </div>
          <p className="muted">Filter by patient name, UHID, or exact phone number.</p>
          <form onSubmit={handleSearch}>
            <label>
              Search query
              <input
                name="q"
                value={searchInput}
                onChange={e => setSearchInput(e.target.value)}
                placeholder="Name, UHID, or phone"
                maxLength={80}
              />
            </label>
            <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
              <button type="submit" disabled={busy}>
                Search
              </button>
              {activeQuery && (
                <button type="button" className="secondary" disabled={busy} onClick={handleClearSearch}>
                  Clear
                </button>
              )}
            </div>
          </form>
        </section>
      </div>

      <section className="card bookings">
        <div className="card-title">
          <h2>Patients</h2>
          <span className="pill">{patientsPage?.total ?? patients.length}</span>
        </div>
        {patients.length === 0 ? (
          <p className="empty">No matching patients found.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>UHID</th>
                  <th>Name</th>
                  <th>Gender</th>
                  <th>DOB</th>
                  <th>Precision</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {patients.map(patient => (
                  <tr key={patient.id}>
                    <td className="reference">{patient.uhid}</td>
                    <td>{patient.name}</td>
                    <td>{patient.gender}</td>
                    <td>{patient.dob ?? '—'}</td>
                    <td>{patient.dob_precision ?? '—'}</td>
                    <td>
                      <button
                        type="button"
                        className="secondary"
                        disabled={busy}
                        onClick={() => handleInspectPatient(patient.id)}
                      >
                        View / Edit
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <PaginationBar
          page={patientsPage}
          label="patients"
          count={patients.length}
          busy={busy}
          onLoadMore={() => {
            void run(async () => {
              await loadPatients(activeQuery, patients.length, true);
            });
          }}
        />
      </section>

      {selectedPatient && (
        <section className="card bookings" aria-label="Selected patient details">
          <div className="card-title">
            <h2>
              {selectedPatient.name} · {selectedPatient.uhid}
            </h2>
            <button type="button" className="secondary" onClick={() => setSelectedPatient(null)}>
              Close
            </button>
          </div>
          <p className="muted">
            ABHA status: {selectedPatient.abha_verified ? 'Verified' : 'Unverified local capture'}
          </p>
          <form onSubmit={handleUpdatePatient}>
            <div className="field-row">
              <label>
                Full name
                <input value={editName} onChange={e => setEditName(e.target.value)} required maxLength={160} />
              </label>
              <label>
                Gender
                <select
                  value={editGender}
                  onChange={e => setEditGender(e.target.value as 'unknown' | 'male' | 'female' | 'other')}
                >
                  <option value="unknown">unknown</option>
                  <option value="male">male</option>
                  <option value="female">female</option>
                  <option value="other">other</option>
                </select>
              </label>
            </div>
            <div className="field-row">
              <label>
                Date of birth
                <input type="date" value={editDob} onChange={e => setEditDob(e.target.value)} />
              </label>
              <label>
                Phone
                <input value={editPhone} onChange={e => setEditPhone(e.target.value)} maxLength={16} />
              </label>
              <label>
                ABHA (14 digits)
                <input value={editAbha} onChange={e => setEditAbha(e.target.value)} maxLength={14} />
              </label>
            </div>
            <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
              <button type="submit" disabled={busy}>
                Save demographics
              </button>
            </div>
          </form>
        </section>
      )}
    </PortalShell>
  );
}
