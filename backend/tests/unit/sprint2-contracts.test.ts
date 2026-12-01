import { describe, expect, it } from 'vitest';
import { buildAbdmBundle } from '../../packages/contracts/abdm';
import { whatsappTemplate } from '../../apps/api/whatsapp';
import { checkInInput } from '../../packages/contracts/consultation';

const APPOINTMENT_REMINDER_COPY = {
  en: '{{1}}: Reminder for your appointment with {{2}} on {{3}} at {{4}}. Check in / details: {{5}}',
  hi: '{{1}}: {{2}} के साथ {{3}} को {{4}} बजे आपकी अपॉइंटमेंट की याद दिलाई जा रही है। विवरण: {{5}}',
  mr: '{{1}}: {{2}} यांच्यासोबत {{3}} रोजी {{4}} वाजताच्या भेटीची आठवण. तपशील: {{5}}',
} as const;

describe('Sprint 2 Cycle 2 contract fixes', () => {
  it('returns a separate FHIR envelope with real NRCeS resources', () => {
    const result = buildAbdmBundle({
      tenantCode: 'ALPHA',
      patientId: '10000000-0000-4000-8000-000000000001',
      visitId: '10000000-0000-4000-8000-000000000002',
      careContextId: 'ctx-1',
      consentArtefactId: 'artefact-1',
      language: 'hi',
      assessment: 'Synthetic viral fever',
      medications: [{ display_name: 'Synthetic tablet', dose: '1 tab', route: 'oral', frequency: 'BD', duration: '3 days' }],
    });
    expect(Object.keys(result)).toEqual(expect.arrayContaining(['bundle', 'careContext', 'fidelius', 'validation']));
    expect(result.bundle).not.toHaveProperty('careContext');
    expect(result.bundle).not.toHaveProperty('fidelius');
    expect(result.bundle).not.toHaveProperty('validation');
    const resourceTypes = result.bundle.entry.map((entry: { resource: { resourceType: string } }) => entry.resource.resourceType);
    for (const type of ['Patient', 'Practitioner', 'Organization', 'Encounter', 'MedicationRequest']) {
      expect(resourceTypes).toContain(type);
    }
    const documents = result.bundle.entry
      .filter((entry: { resource: { resourceType: string } }) => entry.resource.resourceType === 'Bundle')
      .map((entry: { resource: { entry: Array<{ resource: { resourceType: string; section?: Array<{ entry: Array<{ reference: string }> }> } }> } }) => entry.resource.entry[0]!.resource);
    expect(documents).toHaveLength(2);
    for (const document of documents) {
      expect(document.section?.length).toBe(2);
      expect(document.section?.some(section => section.entry.some(entry => entry.reference === 'Encounter/10000000-0000-4000-8000-000000000002'))).toBe(true);
      expect(document.section?.some(section => section.entry.some(entry => entry.reference.startsWith('urn:uuid:medicationrequest-')))).toBe(true);
    }
    const medication = result.bundle.entry.find((entry: { resource: { resourceType: string } }) => entry.resource.resourceType === 'MedicationRequest')!.resource as {
      medicationCodeableConcept: { text: string }; dosageInstruction: Array<{ text: string; route: { text: string } }>;
    };
    expect(medication.medicationCodeableConcept.text).toBe('Synthetic tablet');
    expect(medication.dosageInstruction[0]?.text).toContain('1 tab');
    expect(medication.dosageInstruction[0]?.route.text).toBe('oral');
    const serialised = JSON.stringify(result.bundle);
    expect(serialised).toContain('OPConsultRecord');
    expect(serialised).toContain('PrescriptionRecord');
    expect(serialised).toContain('nrces.in/ndhm/fhir/r4/StructureDefinition');
    expect(result.fidelius).toMatchObject({ curve: 'short-weierstrass-curve25519', status: 'VALIDATION_PENDING' });
    expect(result.fidelius.kdf).toBe('HKDF-SHA256');
  });

  it('uses exact Utility WhatsApp copy for OPD and reminder templates in en, hi and mr', () => {
    expect(whatsappTemplate('en', 'opd_rx')).toMatchObject({
      name: 'opd_rx_en',
      category: 'UTILITY',
      language: 'en',
      copy: '{{1}}: Your visit record ({{2}}) is ready. Open your secure portal link to view: {{3}}',
    });
    expect(whatsappTemplate('hi', 'opd_rx')).toMatchObject({
      name: 'opd_rx_hi',
      category: 'UTILITY',
      language: 'hi',
      copy: '{{1}}: आपकी विज़िट का रिकॉर्ड ({{2}}) तैयार है। देखने के लिए सुरक्षित पोर्टल लिंक खोलें: {{3}}',
    });
    expect(whatsappTemplate('mr', 'opd_rx')).toMatchObject({
      name: 'opd_rx_mr',
      category: 'UTILITY',
      language: 'mr',
      copy: '{{1}}: तुमच्या भेटीची नोंद ({{2}}) तयार आहे. पाहण्यासाठी सुरक्षित पोर्टल लिंक उघडा: {{3}}',
    });
    for (const language of ['en', 'hi', 'mr'] as const) {
      expect(whatsappTemplate(language, 'appointment_reminder')).toMatchObject({
        name: `appointment_reminder_${language}`,
        category: 'UTILITY',
        language,
        copy: APPOINTMENT_REMINDER_COPY[language],
      });
    }
  });
});

describe('queue triage input contract', () => {
  it('requires an auditable reason for STAT and emergency bypasses', () => {
    const patient_id = '10000000-0000-4000-8000-000000000001';
    expect(checkInInput.safeParse({ patient_id, triage_priority: 'STAT' }).success).toBe(false);
    expect(checkInInput.safeParse({ patient_id, triage_priority: 'EMERGENCY', triage_reason: 'Synthetic emergency' }).success).toBe(true);
    expect(checkInInput.parse({ patient_id }).triage_priority).toBe('ROUTINE');
  });
});
