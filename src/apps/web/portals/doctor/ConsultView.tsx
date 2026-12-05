'use client';

import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { apiRequest, downloadApiBlob } from '../../shared/api';
import { useClinicAuth } from '../../shared/auth';
import { PortalShell } from '../../shared/PortalShell';
import type { DraftContent, LabTest, PharmacyItem, Visit, VisitDetail } from '../../shared/types';
import { usePortalAction } from '../../shared/useAction';
import { DOCTOR_DEFAULT_EMAIL, DOCTOR_NAV } from './DoctorNav';

interface DiagnosisItem {
  code: string;
  display: string;
  certainty: 'PROVISIONAL' | 'CONFIRMED';
}

interface TimelineResponse {
  patient: { id: string; uhid: string; name: string; dob: string | null; gender: string; abha_verified: boolean };
  visits: {
    id: string;
    service_date: string;
    token_no: number;
    state: string;
    doctor_name: string | null;
    signed_at: string | null;
    clinical: Record<string, unknown> | null;
  }[];
  lab_orders: {
    id: string;
    status: string;
    test_code: string;
    test_name: string;
    unit: string;
    result_value: number | null;
    result_text: string | null;
    is_critical: boolean;
  }[];
}

const COMMON_ICD10: { code: string; display: string }[] = [
  { code: 'R50.9', display: 'Fever, unspecified' },
  { code: 'J06.9', display: 'Acute upper respiratory infection' },
  { code: 'A09', display: 'Infectious gastroenteritis and colitis' },
  { code: 'E11.9', display: 'Type 2 diabetes mellitus without complications' },
  { code: 'I10', display: 'Essential (primary) hypertension' },
  { code: 'J45.9', display: 'Asthma, unspecified' },
  { code: 'N39.0', display: 'Urinary tract infection' },
];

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
  const [pharmacyItems, setPharmacyItems] = useState<PharmacyItem[]>([]);
  const [selectedVisitId, setSelectedVisitId] = useState(queryVisitId);
  const [activeVisit, setActiveVisit] = useState<VisitDetail | null>(null);
  const [timeline, setTimeline] = useState<TimelineResponse | null>(null);
  const [fhirPreview, setFhirPreview] = useState<string>('');
  const [loadingVisit, setLoadingVisit] = useState(false);

  const [complaintsText, setComplaintsText] = useState('');
  const [observationsText, setObservationsText] = useState('');
  const [allergyStatus, setAllergyStatus] = useState<AllergyStatus>('UNKNOWN');
  const [language, setLanguage] = useState<ConsultLanguage>('en');
  const [allergiesText, setAllergiesText] = useState('');
  const [diagnoses, setDiagnoses] = useState<DiagnosisItem[]>([]);
  const [icdSelect, setIcdSelect] = useState(COMMON_ICD10[0].code);
  const [icdCode, setIcdCode] = useState(COMMON_ICD10[0].code);
  const [icdDisplay, setIcdDisplay] = useState(COMMON_ICD10[0].display);
  const [icdCertainty, setIcdCertainty] = useState<'PROVISIONAL' | 'CONFIRMED'>('PROVISIONAL');

  const [vitalBp, setVitalBp] = useState('');
  const [vitalPulse, setVitalPulse] = useState('');
  const [vitalTemp, setVitalTemp] = useState('');
  const [vitalSpo2, setVitalSpo2] = useState('');
  const [vitalWeight, setVitalWeight] = useState('');

  const [rxDrug, setRxDrug] = useState('');
  const [rxDose, setRxDose] = useState('1 tab');
  const [rxRoute, setRxRoute] = useState('PO');
  const [rxFreq, setRxFreq] = useState('BD');
  const [rxDur, setRxDur] = useState('5 days');
  const [rxInst, setRxInst] = useState('After food');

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
    const rawDiag = Array.isArray(content?.diagnoses) ? content.diagnoses : [];
    setDiagnoses(
      rawDiag
        .map(item => {
          const rec = asRecord(item);
          if (!rec) return null;
          const code = asString(rec.code);
          const display = asString(rec.display);
          if (!code || !display) return null;
          return {
            code,
            display,
            certainty: (rec.certainty === 'CONFIRMED' ? 'CONFIRMED' : 'PROVISIONAL') as 'PROVISIONAL' | 'CONFIRMED',
          };
        })
        .filter((d): d is DiagnosisItem => d !== null),
    );
    setAssessment(asString(content?.assessment));
    setMedicationsText(formatMedications(content));
    setFollowDate(asString(followUp?.date));
    setFollowInstructions(asString(followUp?.instructions));
  }, []);

  const loadReferenceData = useCallback(async () => {
    if (!token) return;
    try {
      const [visitList, tests, drugs] = await Promise.all([
        apiRequest<Visit[]>('/visits?limit=100&offset=0', token),
        labEnabled ? apiRequest<LabTest[]>('/lab/catalog', token).catch(() => [] as LabTest[]) : Promise.resolve([] as LabTest[]),
        apiRequest<PharmacyItem[]>('/pharmacy/items', token).catch(() => [] as PharmacyItem[]),
      ]);
      setVisits(visitList);
      setLabCatalog(tests);
      setPharmacyItems(drugs);
      if (drugs.length > 0) {
        setRxDrug(prev => prev || drugs[0].brand_name);
      }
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
        setTimeline(null);
        setFhirPreview('');
        hydrateDraftForm(null);
        return;
      }
      setLoadingVisit(true);
      setFhirPreview('');
      try {
        const detail = await apiRequest<VisitDetail>(`/visits/${visitId}`, token);
        setActiveVisit(detail);
        hydrateDraftForm(detail);
        const tl = await apiRequest<TimelineResponse>(`/patients/${detail.patient_id}/timeline`, token).catch(() => null);
        setTimeline(tl && Array.isArray(tl.visits) ? { ...tl, lab_orders: Array.isArray(tl.lab_orders) ? tl.lab_orders : [] } : null);
      } catch (err) {
        setActiveVisit(null);
        setTimeline(null);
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
        ...(diagnoses.length > 0 ? { diagnoses } : {}),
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

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(95px, 1fr))', gap: '0.5rem', marginBottom: '0.5rem' }}>
                <label>
                  BP (mmHg)
                  <input value={vitalBp} onChange={e => setVitalBp(e.target.value)} placeholder="120/80" disabled={busy || isSigned} />
                </label>
                <label>
                  Pulse (bpm)
                  <input value={vitalPulse} onChange={e => setVitalPulse(e.target.value)} placeholder="78" disabled={busy || isSigned} />
                </label>
                <label>
                  Temp (°F)
                  <input value={vitalTemp} onChange={e => setVitalTemp(e.target.value)} placeholder="98.6" disabled={busy || isSigned} />
                </label>
                <label>
                  SpO2 (%)
                  <input value={vitalSpo2} onChange={e => setVitalSpo2(e.target.value)} placeholder="99" disabled={busy || isSigned} />
                </label>
                <label>
                  Weight (kg)
                  <input value={vitalWeight} onChange={e => setVitalWeight(e.target.value)} placeholder="68" disabled={busy || isSigned} />
                </label>
              </div>
              <div style={{ marginBottom: '0.6rem' }}>
                <button
                  type="button"
                  className="secondary"
                  disabled={busy || isSigned}
                  onClick={() => {
                    const lines: string[] = [];
                    if (vitalBp.trim()) lines.push(`${vitalBp.trim()} | mmHg | BP`);
                    if (vitalPulse.trim()) lines.push(`${vitalPulse.trim()} | bpm | PULSE`);
                    if (vitalTemp.trim()) lines.push(`${vitalTemp.trim()} | F | TEMP`);
                    if (vitalSpo2.trim()) lines.push(`${vitalSpo2.trim()} | % | SPO2`);
                    if (vitalWeight.trim()) lines.push(`${vitalWeight.trim()} | kg | WEIGHT`);
                    if (lines.length === 0) return;
                    setObservationsText(prev => (prev.trim() ? `${prev.trim()}\n${lines.join('\n')}` : lines.join('\n')));
                    setVitalBp(''); setVitalPulse(''); setVitalTemp(''); setVitalSpo2(''); setVitalWeight('');
                  }}
                >
                  Add vitals to note
                </button>
              </div>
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

              <div style={{ border: '1px solid #e2e8f0', borderRadius: '8px', padding: '0.75rem', marginBottom: '0.75rem' }}>
                <div className="field-row">
                  <label>
                    Quick ICD-10 diagnosis
                    <select
                      value={icdSelect}
                      disabled={busy || isSigned}
                      onChange={e => {
                        const code = e.target.value;
                        setIcdSelect(code);
                        const match = COMMON_ICD10.find(x => x.code === code);
                        if (match) {
                          setIcdCode(match.code);
                          setIcdDisplay(match.display);
                        }
                      }}
                    >
                      {COMMON_ICD10.map(item => (
                        <option key={item.code} value={item.code}>
                          {item.code} — {item.display}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Certainty
                    <select
                      value={icdCertainty}
                      disabled={busy || isSigned}
                      onChange={e => setIcdCertainty(e.target.value as 'PROVISIONAL' | 'CONFIRMED')}
                    >
                      <option value="PROVISIONAL">PROVISIONAL</option>
                      <option value="CONFIRMED">CONFIRMED</option>
                    </select>
                  </label>
                </div>
                <div className="field-row">
                  <label>
                    ICD-10 code
                    <input value={icdCode} onChange={e => setIcdCode(e.target.value)} disabled={busy || isSigned} maxLength={20} />
                  </label>
                  <label>
                    Diagnosis label
                    <input value={icdDisplay} onChange={e => setIcdDisplay(e.target.value)} disabled={busy || isSigned} maxLength={250} />
                  </label>
                </div>
                <button
                  type="button"
                  className="secondary"
                  disabled={busy || isSigned || !icdCode.trim() || !icdDisplay.trim()}
                  onClick={() => {
                    setDiagnoses(prev => [...prev, { code: icdCode.trim(), display: icdDisplay.trim(), certainty: icdCertainty }]);
                  }}
                >
                  Add ICD-10 diagnosis
                </button>
                {diagnoses.length > 0 && (
                  <ul style={{ marginTop: '0.5rem', marginBottom: 0 }}>
                    {diagnoses.map((d, idx) => (
                      <li key={`${d.code}-${idx}`} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', marginBottom: '0.25rem' }}>
                        <span className="pill">{d.code}</span>
                        <span>{d.display} ({d.certainty})</span>
                        {!isSigned && (
                          <button
                            type="button"
                            className="secondary"
                            onClick={() => setDiagnoses(prev => prev.filter((_, i) => i !== idx))}
                          >
                            Remove
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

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

              <div style={{ border: '1px solid #e2e8f0', borderRadius: '8px', padding: '0.75rem', marginBottom: '0.75rem' }}>
                <div className="field-row">
                  <label>
                    Formulary / Drug search
                    <input
                      list="clinic-drug-catalog"
                      value={rxDrug}
                      onChange={e => setRxDrug(e.target.value)}
                      placeholder="Type or select medicine"
                      disabled={busy || isSigned}
                    />
                    <datalist id="clinic-drug-catalog">
                      {pharmacyItems.map(item => (
                        <option key={item.id} value={item.brand_name}>
                          {item.sku} ({item.schedule_class})
                        </option>
                      ))}
                    </datalist>
                  </label>
                  <label>
                    Dose
                    <input value={rxDose} onChange={e => setRxDose(e.target.value)} disabled={busy || isSigned} />
                  </label>
                  <label>
                    Route
                    <select value={rxRoute} onChange={e => setRxRoute(e.target.value)} disabled={busy || isSigned}>
                      <option value="PO">PO</option>
                      <option value="IV">IV</option>
                      <option value="IM">IM</option>
                      <option value="TOPICAL">TOPICAL</option>
                      <option value="INHALED">INHALED</option>
                    </select>
                  </label>
                </div>
                <div className="field-row">
                  <label>
                    Frequency
                    <select value={rxFreq} onChange={e => setRxFreq(e.target.value)} disabled={busy || isSigned}>
                      <option value="OD">OD (Once daily)</option>
                      <option value="BD">BD (Twice daily)</option>
                      <option value="TDS">TDS (Thrice daily)</option>
                      <option value="QID">QID (4 times daily)</option>
                      <option value="HS">HS (Bedtime)</option>
                      <option value="SOS">SOS (As needed)</option>
                    </select>
                  </label>
                  <label>
                    Duration
                    <input value={rxDur} onChange={e => setRxDur(e.target.value)} disabled={busy || isSigned} />
                  </label>
                  <label>
                    Instructions
                    <input value={rxInst} onChange={e => setRxInst(e.target.value)} disabled={busy || isSigned} />
                  </label>
                </div>
                <button
                  type="button"
                  className="secondary"
                  disabled={busy || isSigned || !rxDrug.trim()}
                  onClick={() => {
                    const line = [rxDrug.trim(), rxDose.trim() || '1 tab', rxRoute, rxFreq, rxDur.trim() || '5 days', rxInst.trim()]
                      .filter(Boolean)
                      .join(' | ');
                    setMedicationsText(prev => (prev.trim() ? `${prev.trim()}\n${line}` : line));
                  }}
                >
                  Add medicine to e-Rx
                </button>
              </div>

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

            <section className="card">
              <div className="card-title">
                <h2>FHIR R4 Bundle</h2>
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={() => {
                    if (!activeVisit) return;
                    void run(async () => {
                      const bundle = await apiRequest<Record<string, unknown>>(`/visits/${activeVisit.id}/fhir`, token);
                      setFhirPreview(JSON.stringify(bundle, null, 2));
                    });
                  }}
                >
                  Inspect FHIR R4
                </button>
              </div>
              {fhirPreview ? (
                <pre style={{ maxHeight: '220px', overflow: 'auto', fontSize: '0.75rem', background: '#f8fafc', padding: '0.6rem', borderRadius: '6px' }}>
                  {fhirPreview}
                </pre>
              ) : (
                <p className="muted" style={{ margin: 0 }}>Preview Medplum FHIR R4 Encounter, Observation, Condition &amp; MedicationRequest resources.</p>
              )}
            </section>

            <section className="card">
              <div className="card-title">
                <h2>Patient clinical timeline</h2>
                <span className="pill">{timeline?.visits?.length ?? 0} visits</span>
              </div>
              {!timeline ? (
                <p className="empty">Timeline unavailable.</p>
              ) : (
                <div style={{ display: 'grid', gap: '0.6rem', maxHeight: '260px', overflowY: 'auto' }}>
                  {(timeline.visits ?? []).map(item => (
                    <div key={item.id} style={{ borderBottom: '1px solid #e2e8f0', paddingBottom: '0.5rem' }}>
                      <div>
                        <strong>{item.service_date}</strong> · Token #{item.token_no} · <span className="pill">{item.state}</span>
                      </div>
                      <div className="muted">
                        Doctor: {item.doctor_name ?? 'Unassigned'}
                        {item.clinical && typeof item.clinical.assessment === 'string' && ` · ${item.clinical.assessment}`}
                      </div>
                    </div>
                  ))}
                  {(timeline.lab_orders ?? []).length > 0 && (
                    <div>
                      <strong>Recent lab results</strong>
                      <ul style={{ margin: '0.35rem 0 0', paddingLeft: '1.1rem' }}>
                        {(timeline.lab_orders ?? []).map(lo => (
                          <li key={lo.id}>
                            {lo.test_code}: {lo.result_text ?? (lo.result_value !== null ? `${lo.result_value} ${lo.unit}` : lo.status)}
                            {lo.is_critical ? ' [CRITICAL]' : ''}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </section>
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
