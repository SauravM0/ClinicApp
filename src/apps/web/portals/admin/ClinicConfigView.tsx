'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { apiRequest } from '../../shared/api';
import { useClinicAuth } from '../../shared/auth';
import { PortalShell } from '../../shared/PortalShell';
import { StatusPill } from '../../shared/StatusPill';
import { usePortalAction } from '../../shared/useAction';
import { ADMIN_DEFAULT_EMAIL, ADMIN_NAV } from './AdminNav';

interface StaffMember {
  id: string;
  email: string;
  display_name: string;
  reg_no: string | null;
  active: boolean;
  role: string;
}

interface ClinicConfig {
  legal_name: string;
  gstin: string | null;
  address: string | null;
  phone: string | null;
  upi_vpa: string;
  invoice_footer: string | null;
  default_slot_minutes: number;
}

export function ClinicConfigView() {
  const { token } = useClinicAuth();
  const { busy, error, notice, setError, setNotice, run, getKey, dropKey } = usePortalAction();
  const [staff, setStaff] = useState<StaffMember[]>([]);

  const [docName, setDocName] = useState('');
  const [docEmail, setDocEmail] = useState('');
  const [docPassword, setDocPassword] = useState('');
  const [docRegNo, setDocRegNo] = useState('');
  const [staffRole, setStaffRole] = useState<'reception' | 'doctor' | 'billing' | 'lab_tech' | 'pharmacist' | 'nurse'>('reception');

  const [legalName, setLegalName] = useState('');
  const [gstin, setGstin] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [upiVpa, setUpiVpa] = useState('sandbox@upi');
  const [invoiceFooter, setInvoiceFooter] = useState('');
  const [slotMinutes, setSlotMinutes] = useState('15');

  const loadData = useCallback(async () => {
    if (!token) return;
    try {
      const [staffRows, cfg] = await Promise.all([
        apiRequest<StaffMember[]>('/admin/staff', token),
        apiRequest<ClinicConfig>('/admin/clinic-config', token),
      ]);
      setStaff(staffRows);
      setLegalName(cfg.legal_name ?? '');
      setGstin(cfg.gstin ?? '');
      setAddress(cfg.address ?? '');
      setPhone(cfg.phone ?? '');
      setUpiVpa(cfg.upi_vpa ?? 'sandbox@upi');
      setInvoiceFooter(cfg.invoice_footer ?? '');
      setSlotMinutes(String(cfg.default_slot_minutes ?? 15));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load clinic configuration');
    }
  }, [token, setError]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  function handleOnboardStaff(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      const body = {
        display_name: docName.trim(),
        email: docEmail.trim().toLowerCase(),
        password: docPassword,
        role: staffRole,
        ...(staffRole === 'doctor' ? { reg_no: docRegNo.trim() } : {}),
      };
      const created = await apiRequest<StaffMember>('/admin/staff', token, {
        body,
        idempotencyKey: getKey({ op: 'onboard-staff', email: body.email, role: body.role }),
      });
      dropKey({ op: 'onboard-staff', email: body.email, role: body.role });
      setDocName('');
      setDocEmail('');
      setDocPassword('');
      setDocRegNo('');
      await loadData();
      setNotice(`Onboarded ${created.display_name} as ${created.role}.`);
    });
  }

  function handleToggleStaffActive(member: StaffMember) {
    void run(async () => {
      const body = { active: !member.active };
      await apiRequest<StaffMember>(`/admin/staff/${member.id}`, token, {
        method: 'PUT',
        body,
        idempotencyKey: getKey({ op: 'toggle-doc', id: member.id, active: body.active }),
      });
      dropKey({ op: 'toggle-doc', id: member.id, active: body.active });
      await loadData();
      setNotice(`Updated status for ${member.display_name}.`);
    });
  }

  function handleSaveConfig(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      const body = {
        legal_name: legalName.trim(),
        gstin: gstin.trim() ? gstin.trim().toUpperCase() : null,
        address: address.trim() || null,
        phone: phone.trim() || null,
        upi_vpa: upiVpa.trim(),
        invoice_footer: invoiceFooter.trim() || null,
        default_slot_minutes: Number(slotMinutes) || 15,
      };
      await apiRequest('/admin/clinic-config', token, {
        method: 'PUT',
        body,
        idempotencyKey: getKey({ op: 'clinic-config', ...body }),
      });
      dropKey({ op: 'clinic-config', ...body });
      await loadData();
      setNotice('Clinic & GST configuration saved.');
    });
  }

  return (
    <PortalShell
      portal="admin"
      caption="ADMIN PORTAL"
      title="Staff & Clinic Config"
      subtitle="Manage branch staff access, doctors, and clinic billing settings."
      nav={ADMIN_NAV}
      defaultEmail={ADMIN_DEFAULT_EMAIL}
      error={error}
      notice={notice}
    >
      <div className="forms-grid">
        <section className="card">
          <div className="card-title">
            <h2>Onboard branch staff</h2>
            <span className="pill">STAFF ACCESS</span>
          </div>
          <form onSubmit={handleOnboardStaff}>
            <label>
              Staff full name
              <input value={docName} onChange={e => setDocName(e.target.value)} placeholder="Asha Mehta" required />
            </label>
            <div className="field-row">
              <label>
                Email
                <input type="email" value={docEmail} onChange={e => setDocEmail(e.target.value)} placeholder="asha@clinic.example" required />
              </label>
              <label>
                Branch role
                <select value={staffRole} onChange={e => setStaffRole(e.target.value as typeof staffRole)}>
                  <option value="reception">Reception</option>
                  <option value="doctor">Doctor</option>
                  <option value="billing">Billing</option>
                  <option value="lab_tech">Lab technician</option>
                  <option value="pharmacist">Pharmacy</option>
                  <option value="nurse">Nurse</option>
                </select>
              </label>
            </div>
            {staffRole === 'doctor' && (
              <label>
                Medical registration number
                <input value={docRegNo} onChange={e => setDocRegNo(e.target.value)} placeholder="MMC-2026-4411" minLength={4} maxLength={30} required />
              </label>
            )}
            <label>
              Initial password
              <input type="password" value={docPassword} onChange={e => setDocPassword(e.target.value)} minLength={8} required />
            </label>
            <button type="submit" disabled={busy}>
              Onboard staff member
            </button>
          </form>
        </section>

        <section className="card">
          <div className="card-title">
            <h2>Branch GST &amp; billing config</h2>
            <span className="pill">BRANCH SETTINGS</span>
          </div>
          <form onSubmit={handleSaveConfig}>
            <div className="field-row">
              <label>
                Clinic legal name
                <input value={legalName} onChange={e => setLegalName(e.target.value)} required />
              </label>
              <label>
                GSTIN (15 chars, optional)
                <input value={gstin} onChange={e => setGstin(e.target.value)} maxLength={15} placeholder="27AAACA1234A1Z5" />
              </label>
            </div>
            <div className="field-row">
              <label>
                Address
                <input value={address} onChange={e => setAddress(e.target.value)} />
              </label>
              <label>
                Contact phone
                <input value={phone} onChange={e => setPhone(e.target.value)} />
              </label>
            </div>
            <div className="field-row">
              <label>
                UPI VPA
                <input value={upiVpa} onChange={e => setUpiVpa(e.target.value)} required />
              </label>
              <label>
                Default slot (minutes)
                <input type="number" min={5} max={120} value={slotMinutes} onChange={e => setSlotMinutes(e.target.value)} required />
              </label>
            </div>
            <label>
              Invoice footer
              <input value={invoiceFooter} onChange={e => setInvoiceFooter(e.target.value)} placeholder="Thank you for visiting our clinic." />
            </label>
            <button type="submit" disabled={busy}>
              Save clinic configuration
            </button>
          </form>
        </section>
      </div>

      <section className="card bookings">
        <div className="card-title">
          <h2>Branch staff directory</h2>
          <span className="pill">{staff.length}</span>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Role</th>
                <th>Reg. No.</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {staff.map(member => (
                <tr key={member.id}>
                  <td>{member.display_name}</td>
                  <td className="reference">{member.email}</td>
                  <td><span className="pill">{member.role}</span></td>
                  <td className="reference">{member.reg_no ?? '—'}</td>
                  <td><StatusPill value={member.active ? 'ENABLED' : 'DISABLED'} label={member.active ? 'Active' : 'Inactive'} /></td>
                  <td>
                    {member.role !== 'admin' ? (
                      <button type="button" className="secondary" disabled={busy} onClick={() => handleToggleStaffActive(member)}>
                        {member.active ? 'Deactivate' : 'Activate'}
                      </button>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </PortalShell>
  );
}
