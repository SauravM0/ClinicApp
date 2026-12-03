'use client';

import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { apiRequest, downloadApiBlob } from '../../shared/api';
import { useClinicAuth } from '../../shared/auth';
import { PortalShell } from '../../shared/PortalShell';
import type { DraftContent, LabTest, Visit, VisitDetail } from '../../shared/types';
import { usePortalAction } from '../../shared/useAction';
import { DOCTOR_DEFAULT_EMAIL, DOCTOR_NAV } from './DoctorNav';

type AllergyStatus = 'UNKNOWN' | 'NONE_REPORTED' | 'KNOWN';
type ConsultLanguage = 'en' | 'hi' | 'mr';

interface ParsedComplaint {
  text: string;
  duration_text?: string;
}

interface ParsedObservation {
  code?: string;
  value: string;
  unit?: string;
}

interface ParsedAllergy {
  substance: string;
  reaction?: string;
  severity?: string;
}

interface ParsedMedication {
  display_name: string;
  dose: string;
  route: string;
  frequency: string;
  duration: string;
  instructions?: string;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function formatComplaints(content: DraftContent | undefined): string {
  const list = content?.complaints;
  if (!Array.isArray(list)) return '';
  return list
    .map(item => {
      const rec = asRecord(item);
      if (!rec) return '';
      const text = asString(rec.text);
      const duration = asString(rec.duration_text);
      return duration ? `${text} | ${duration}` : text;
    })
    .filter(Boolean)
    .join('\n');
}

function formatObservations(content: DraftContent | undefined): string {
  const list = content?.observations;
  if (!Array.isArray(list)) return '';
  return list
    .map(item => {
      const rec = asRecord(item);
      if (!rec) return '';
      const value = asString(rec.value);
      const unit = asString(rec.unit);
      const code = asString(rec.code);
      if (!value) return '';
      if (code) return `${value} | ${unit} | ${code}`;
      if (unit) return `${value} | ${unit}`;
      return value;
    })
    .filter(Boolean)
    .join('\n');
}

function formatAllergies(content: DraftContent | undefined): string {
  const list = content?.allergies;
  if (!Array.isArray(list)) return '';
  return list
    .map(item => {
      const rec = asRecord(item);
      if (!rec) return '';
      const substance = asString(rec.substance);
      const reaction = asString(rec.reaction);
      const severity = asString(rec.severity);
      if (!substance) return '';
      if (severity) return `${substance} | ${reaction} | ${severity}`;
      if (reaction) return `${substance} | ${reaction}`;
      return substance;
    })
    .filter(Boolean)
    .join('\n');
}

function formatMedications(content: DraftContent | undefined): string {
  const list = content?.medications;
  if (!Array.isArray(list)) return '';
  return list
    .map(item => {
      const rec = asRecord(item);
      if (!rec) return '';
      const parts = [
        asString(rec.display_name),
        asString(rec.dose),
        asString(rec.route),
        asString(rec.frequency),
        asString(rec.duration),
      ];
      const instructions = asString(rec.instructions);
      if (instructions) parts.push(instructions);
      return parts.filter(Boolean).join(' | ');
    })
    .filter(Boolean)
    .join('\n');
}

function parseLines(text: string): string[] {
  return text
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean);
}

function parseComplaints(text: string): ParsedComplaint[] {
  return parseLines(text).map(line => {
    const [complaintText = '', duration = ''] = line.split('|').map(s => s.trim());
    if (!complaintText) {
      throw new Error(`Invalid complaint line: "${line}"`);
    }
    return duration ? { text: complaintText, duration_text: duration } : { text: complaintText };
  });
}

function parseObservations(text: string): ParsedObservation[] {
  return parseLines(text).map(line => {
    const [value = '', unit = '', code = ''] = line.split('|').map(s => s.trim());
    if (!value) {
      throw new Error(`Observation line "${line}" must start with a value.`);
    }
    return {
      value,
      ...(unit ? { unit } : {}),
      ...(code ? { code } : {}),
    };
  });
}

function parseAllergies(text: string): ParsedAllergy[] {
  return parseLines(text).map(line => {
    const [substance = '', reaction = '', severity = ''] = line.split('|').map(s => s.trim());
    if (!substance) {
      throw new Error(`Allergy line "${line}" must start with a substance.`);
    }
    return {
      substance,
      ...(reaction ? { reaction } : {}),
      ...(severity ? { severity } : {}),
    };
  });
}

function parseMedications(text: string): ParsedMedication[] {
  return parseLines(text).map(line => {
    const [display_name = '', dose = '', route = '', frequency = '', duration = '', ...rest] = line
      .split('|')
      .map(s => s.trim());
    if (!display_name || !dose || !route || !frequency || !duration) {
      throw new Error(
        `Medication line "${line}" must follow: name | dose | route | frequency | duration | instructions`,
      );
    }
    const instructions = rest.join(' | ').trim();
    return {
      display_name,
      dose,
      route,
      frequency,
      duration,
      ...(instructions ? { instructions } : {}),
    };
  });
}

function readAllergyStatus(value: unknown): AllergyStatus {
  if (value === 'NONE_REPORTED' || value === 'KNOWN') return value;
  return 'UNKNOWN';
}

function readLanguage(value: unknown): ConsultLanguage {
  if (value === 'hi' || value === 'mr') return value;
  return 'en';
}

function ConsultContent({
  action,
}: {
  action: ReturnType<typeof usePortalAction>;
}) {
  const searchParams = useSearchParams();
  const queryVisitId = searchParams.get('visitId') ?? '';
  const { token, context, moduleEnabled } = useClinicAuth();
  const { setError, setNotice, run, getKey, dropKey } = action;
  const labEnabled = moduleEnabled('LAB');

  const [visits, setVisits] = useState<Visit[]>([]);
  const [labCatalog, setLabCatalog] = useState<LabTest[]>([]);
  const [selectedVisitId, setSelectedVisitId] = useState(queryVisitId);
  const [activeVisit, setActiveVisit] = useState<VisitDetail | null>(null);
  const [loadingVisit, setLoadingVisit] = useState(false);

  const [complaintsText, setComplaintsText] = useState('');
  const [observationsText, setObservationsText] = useState('');
  const [allergyStatus, setAllergyStatus] = useState<AllergyStatus>('UNKNOWN');
  const [language, setLanguage] = useState<ConsultLanguage>('en');
  const [allergiesText, setAllergiesText] = useState('');
  const [assessment, setAssessment] = useState('');
  const [medicationsText, setMedicationsText] = useState('');
  const [followDate, setFollowDate] = useState('');
  const [followInstructions, setFollowInstructions] = useState('');

  const [addendumNote, setAddendumNote] = useState('');
  const [addendumReason, setAddendumReason] = useState('');
  const [selectedTestCode, setSelectedTestCode] = useState('');

  useEffect(() => {
    if (queryVisitId) {
      setSelectedVisitId(queryVisitId);
    }
  }, [queryVisitId]);

  const hydrateDraftForm = useCallback((detail: VisitDetail | null) => {
    const content = detail?.draft?.content;
    const followUp = asRecord(content?.follow_up);
    setComplaintsText(formatComplaints(content));
    setObservationsText(formatObservations(content));
    setAllergyStatus(readAllergyStatus(content?.allergy_status));
    setLanguage(readLanguage(content?.language));
    setAllergiesText(formatAllergies(content));
    setAssessment(asString(content?.assessment));
    setMedicationsText(formatMedications(content));
    setFollowDate(asString(followUp?.date));
    setFollowInstructions(asString(followUp?.instructions));
  }, []);

  const loadReferenceData = useCallback(async () => {
    if (!token) return;
    try {
      const [visitList, tests] = await Promise.all([
        apiRequest<Visit[]>('/visits?limit=100&offset=0', token),
        labEnabled ? apiRequest<LabTest[]>('/lab/catalog', token).catch(() => [] as LabTest[]) : Promise.resolve([] as LabTest[]),
      ]);
      setVisits(visitList);
      setLabCatalog(tests);
      if (tests.length > 0) {
        setSelectedTestCode(prev => prev || tests[0].code);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load consultation workspace');
    }
  }, [token, labEnabled, setError]);

  const loadVisitDetail = useCallback(
    async (visitId: string) => {
      if (!token || !visitId) {
        setActiveVisit(null);
        hydrateDraftForm(null);
        return;
      }
      setLoadingVisit(true);
      try {
        const detail = await apiRequest<VisitDetail>(`/visits/${visitId}`, token);
        setActiveVisit(detail);
        hydrateDraftForm(detail);
      } catch (err) {
        setActiveVisit(null);
        setError(err instanceof Error ? err.message : 'Unable to load visit details');
      } finally {
        setLoadingVisit(false);
      }
    },
    [token, hydrateDraftForm, setError],
  );

  useEffect(() => {
    void loadReferenceData();
  }, [loadReferenceData]);

  useEffect(() => {
    void loadVisitDetail(selectedVisitId);
  }, [selectedVisitId, loadVisitDetail]);

  function handleSaveDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeVisit) return;
    void run(async () => {
      const complaints = parseComplaints(complaintsText);
      const observations = parseObservations(observationsText);
      const allergies = parseAllergies(allergiesText);
      if (allergyStatus === 'KNOWN' && allergies.length === 0) {
        throw new Error('KNOWN allergy status requires at least one allergy entry.');
      }
      const medications = parseMedications(medicationsText);
      const trimmedAssessment = assessment.trim();
      const trimmedFollowInstructions = followInstructions.trim();
      const followUp =
        followDate || trimmedFollowInstructions
          ? {
              ...(followDate ? { date: followDate } : {}),
              ...(trimmedFollowInstructions ? { instructions: trimmedFollowInstructions } : {}),
            }
          : undefined;

      const body = {
        expected_version: activeVisit.document?.current_version ?? 0,
        complaints,
        observations,
        allergy_status: allergyStatus,
        allergies,
        ...(trimmedAssessment ? { assessment: trimmedAssessment } : {}),
        medications,
        ...(followUp ? { follow_up: followUp } : {}),
        language,
      };
      const idemScope = { op: 'consult-draft', visitId: activeVisit.id, ...body };
      await apiRequest(`/visits/${activeVisit.id}/draft`, token, {
        method: 'PUT',
        body,
        idempotencyKey: getKey(idemScope),
      });
      dropKey(idemScope);
      setNotice('Consultation draft saved.');
      await loadVisitDetail(activeVisit.id);
    });
  }

  function handleSignDocument() {
    if (!activeVisit?.document || !activeVisit.draft) return;
    const doc = activeVisit.document;
    const body = {
      expected_version: doc.current_version,
      reviewed_content_hash: activeVisit.draft.content_hash,
    };
    const idemScope = { op: 'consult-sign', documentId: doc.id, ...body };
    void run(async () => {
      await apiRequest(`/clinical-documents/${doc.id}/sign`, token, {
        body,
        idempotencyKey: getKey(idemScope),
      });
      dropKey(idemScope);
      setNotice('Prescription signed.');
      await loadVisitDetail(activeVisit.id);
    });
  }

  function handleRecordAddendum(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeVisit?.document) return;
    const docId = activeVisit.document.id;
    const trimmedReason = addendumReason.trim();
    const body = {
      note: addendumNote.trim(),
      ...(trimmedReason ? { reason: trimmedReason } : {}),
    };
    const idemScope = { op: 'consult-addendum', documentId: docId, ...body };
    void run(async () => {
      await apiRequest(`/clinical-documents/${docId}/addendum`, token, {
        body,
        idempotencyKey: getKey(idemScope),
      });
      dropKey(idemScope);
      setAddendumNote('');
      setAddendumReason('');
      setNotice('Addendum recorded.');
      await loadVisitDetail(activeVisit.id);
    });
  }

  function handleDownloadPdf(signed: boolean) {
    if (!activeVisit?.document) return;
    const doc = activeVisit.document;
    const version = doc.current_version;
    const filename = signed
      ? `prescription-${doc.id}-v${version}.pdf`
      : `draft-${doc.id}-v${version}.pdf`;
    void run(async () => {
      await downloadApiBlob(`/clinical-documents/${doc.id}/versions/${version}/download`, token, filename);
      setNotice(signed ? 'Signed PDF downloaded.' : 'Draft PDF downloaded.');
    });
  }

  function handleOrderLab(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeVisit || !selectedTestCode) return;
    const body = {
      patient_id: activeVisit.patient_id,
      visit_id: activeVisit.id,
      test_code: selectedTestCode,
    };
    const idemScope = { op: 'consult-lab-order', ...body };
    void run(async () => {
      await apiRequest('/lab/orders', token, {
        body,
        idempotencyKey: getKey(idemScope),
      });
      dropKey(idemScope);
      setNotice(`Lab order placed for ${selectedTestCode}.`);
    });
  }

  function handleVisitTransition(targetState: 'IN_CONSULT' | 'COMPLETED') {
    if (!activeVisit) return;
    const body = { expected_version: activeVisit.version, target_state: targetState };
    const idemScope = { op: 'consult-transition', visitId: activeVisit.id, ...body };
    void run(async () => {
      await apiRequest(`/visits/${activeVisit.id}/transitions`, token, {
        body,
        idempotencyKey: getKey(idemScope),
      });
      dropKey(idemScope);
      setNotice(`Visit #${activeVisit.token_no} moved to ${targetState}.`);
      await Promise.all([loadVisitDetail(activeVisit.id), loadReferenceData()]);
    });
  }

  const busy = action.busy || loadingVisit;
  const doc = activeVisit?.document ?? null;
  const draft = activeVisit?.draft ?? null;
  const isSigned = doc?.status === 'SIGNED';

  return (
    <>
      <section className="card" style={{ marginBottom: '1.4rem' }}>
        <div className="card-title">
          <h2>Select patient visit</h2>
          {activeVisit && <span className="pill">{activeVisit.state}</span>}
        </div>
        <p className="muted">Choose an OPD visit from the queue or open directly via visitId.</p>
        <div className="field-row" style={{ alignItems: 'end' }}>
          <label>
            Visit
            <select
              value={selectedVisitId}
              disabled={busy}
              onChange={e => setSelectedVisitId(e.target.value)}
            >
              <option value="">-- Select a visit --</option>
              {visits.map(v => (
                <option key={v.id} value={v.id}>
                  #{v.token_no} · {v.patient_name} ({v.uhid}) · {v.state}
                </option>
              ))}
            </select>
          </label>
          {activeVisit && (
            <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', alignItems: 'center' }}>
              {activeVisit.state === 'WAITING_DOCTOR' && context?.role === 'doctor' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleVisitTransition('IN_CONSULT')}
                >
                  Start consult
                </button>
              )}
              {activeVisit.state === 'IN_CONSULT' && context?.role === 'doctor' && (
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={() => handleVisitTransition('COMPLETED')}
                >
                  Complete visit
                </button>
              )}
            </div>
          )}
        </div>
        {activeVisit && (
          <p className="muted" style={{ marginTop: '0.9rem', marginBottom: 0 }}>
            <strong>{activeVisit.patient_name}</strong> · <span className="reference">{activeVisit.uhid}</span> ·
            Token #{activeVisit.token_no} · Doctor: {activeVisit.doctor_name ?? 'Unassigned'}
          </p>
        )}
      </section>

      {!activeVisit ? (
        <section className="card">
          <p className="empty">
            {loadingVisit ? 'Loading visit details…' : 'Select a visit above to begin consultation documentation.'}
          </p>
        </section>
      ) : (
        <div className="forms-grid">
          <section className="card">
            <div className="card-title">
              <h2>Consultation notes</h2>
              <span className="pill">v{doc?.current_version ?? 0}</span>
            </div>
            <p className="muted">
              Enter one item per line using pipe delimiters. Visit must be IN_CONSULT to save a draft.
            </p>
            <form onSubmit={handleSaveDraft}>
              <label>
                Complaints <span>(text | duration)</span>
                <textarea
                  rows={3}
                  value={complaintsText}
                  onChange={e => setComplaintsText(e.target.value)}
                  placeholder="Fever | 3 days"
                  disabled={busy || isSigned}
                />
              </label>

              <label>
                Observations / Vitals <span>(value | unit | code)</span>
                <textarea
                  rows={3}
                  value={observationsText}
                  onChange={e => setObservationsText(e.target.value)}
                  placeholder="101.2 | F | TEMP"
                  disabled={busy || isSigned}
                />
              </label>

              <div className="field-row">
                <label>
                  Allergy status
                  <select
                    value={allergyStatus}
                    onChange={e => setAllergyStatus(readAllergyStatus(e.target.value))}
                    disabled={busy || isSigned}
                  >
                    <option value="UNKNOWN">UNKNOWN</option>
                    <option value="NONE_REPORTED">NONE_REPORTED</option>
                    <option value="KNOWN">KNOWN</option>
                  </select>
                </label>

                <label>
                  Language
                  <select
                    value={language}
                    onChange={e => setLanguage(readLanguage(e.target.value))}
                    disabled={busy || isSigned}
                  >
                    <option value="en">English (en)</option>
                    <option value="hi">Hindi (hi)</option>
                    <option value="mr">Marathi (mr)</option>
                  </select>
                </label>
              </div>

              <label>
                Allergies <span>(substance | reaction | severity)</span>
                <textarea
                  rows={2}
                  value={allergiesText}
                  onChange={e => setAllergiesText(e.target.value)}
                  placeholder="Penicillin | Rash | Moderate"
                  disabled={busy || isSigned}
                />
              </label>

              <label>
                Assessment
                <textarea
                  rows={3}
                  value={assessment}
                  onChange={e => setAssessment(e.target.value)}
                  placeholder="Clinical impression and provisional diagnosis"
                  disabled={busy || isSigned}
                />
              </label>

              <label>
                Medications <span>(name | dose | route | frequency | duration | instructions)</span>
                <textarea
                  rows={4}
                  value={medicationsText}
                  onChange={e => setMedicationsText(e.target.value)}
                  placeholder="Paracetamol 500mg | 1 tab | PO | TID | 5 days | After food"
                  disabled={busy || isSigned}
                />
              </label>

              <div className="field-row">
                <label>
                  Follow-up date
                  <input
                    type="date"
                    value={followDate}
                    onChange={e => setFollowDate(e.target.value)}
                    disabled={busy || isSigned}
                  />
                </label>
                <label>
                  Follow-up instructions
                  <input
                    value={followInstructions}
                    onChange={e => setFollowInstructions(e.target.value)}
                    placeholder="Review after 5 days with reports"
                    disabled={busy || isSigned}
                  />
                </label>
              </div>

              {!isSigned && (
                <button type="submit" disabled={busy}>
                  Save consultation draft
                </button>
              )}
            </form>
          </section>

          <div style={{ display: 'grid', gap: '1.4rem', alignContent: 'start' }}>
            <section className="card">
              <div className="card-title">
                <h2>Sign &amp; documents</h2>
                <span className="pill">{doc?.status ?? 'NEW'}</span>
              </div>
              <p className="muted">
                Review the saved consultation draft before signing or downloading prescription PDFs.
              </p>

              {isSigned && doc ? (
                <div style={{ display: 'grid', gap: '1.1rem' }}>
                  <div>
                    <button type="button" disabled={busy} onClick={() => handleDownloadPdf(true)}>
                      Download signed PDF
                    </button>
                  </div>
                  <form onSubmit={handleRecordAddendum}>
                    <label>
                      Record addendum
                      <textarea
                        rows={3}
                        required
                        value={addendumNote}
                        onChange={e => setAddendumNote(e.target.value)}
                        placeholder="Additional clinical note after signing"
                        disabled={busy}
                      />
                    </label>
                    <label>
                      Reason <span>(optional)</span>
                      <input
                        value={addendumReason}
                        onChange={e => setAddendumReason(e.target.value)}
                        placeholder="Clarification / follow-up note"
                        disabled={busy}
                      />
                    </label>
                    <button type="submit" disabled={busy}>
                      Record addendum
                    </button>
                  </form>
                </div>
              ) : doc && doc.current_version > 0 && draft ? (
                <div style={{ display: 'grid', gap: '0.8rem' }}>
                  <p className="muted" style={{ margin: 0 }}>
                    Saved draft v{doc.current_version} · Hash{' '}
                    <span className="reference">{draft.content_hash.slice(0, 12)}…</span>
                  </p>
                  <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy}
                      onClick={() => handleDownloadPdf(false)}
                    >
                      Preview draft PDF
                    </button>
                    {context?.role === 'doctor' && (
                      <button type="button" disabled={busy} onClick={handleSignDocument}>
                        Sign prescription
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <p className="empty">Save a consultation draft to preview or sign the prescription.</p>
              )}
            </section>

            {labEnabled && (
              <section className="card">
                <div className="card-title">
                  <h2>Order lab test</h2>
                  <span className="pill">LAB</span>
                </div>
                <p className="muted">Place a diagnostic order linked directly to this patient visit.</p>
                {labCatalog.length === 0 ? (
                  <p className="empty">No active lab tests found in branch catalog.</p>
                ) : (
                  <form onSubmit={handleOrderLab}>
                    <label>
                      Lab test
                      <select
                        value={selectedTestCode}
                        onChange={e => setSelectedTestCode(e.target.value)}
                        disabled={busy}
                      >
                        {labCatalog.map(test => (
                          <option key={test.id} value={test.code}>
                            {test.code} · {test.name} ({test.unit})
                          </option>
                        ))}
                      </select>
                    </label>
                    <button type="submit" disabled={busy || !selectedTestCode}>
                      Order lab test
                    </button>
                  </form>
                )}
              </section>
            )}
          </div>
        </div>
      )}
    </>
  );
}

export function ConsultView() {
  const action = usePortalAction();

  return (
    <PortalShell
      portal="doctor"
      caption="Doctor portal"
      title="Consultation"
      subtitle="Document complaints, vitals, assessment, medications, sign prescriptions, and order labs."
      nav={DOCTOR_NAV}
      defaultEmail={DOCTOR_DEFAULT_EMAIL}
      error={action.error}
      notice={action.notice}
    >
      <ConsultContent action={action} />
    </PortalShell>
  );
}
