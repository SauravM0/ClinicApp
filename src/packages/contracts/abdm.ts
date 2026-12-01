import { encryptFidelius } from './fidelius';

const NRCES_PROFILE = 'https://nrces.in/ndhm/fhir/r4/StructureDefinition';

export interface AbdmMedication {
  display_name: string;
  dose?: string;
  route?: string;
  frequency?: string;
  duration?: string;
  instructions?: string;
}

export interface AbdmBundleInput {
  tenantCode: string;
  patientId: string;
  visitId: string;
  careContextId: string;
  consentArtefactId: string;
  language: 'en' | 'hi' | 'mr';
  assessment: string;
  medications?: AbdmMedication[];
  patientName?: string;
  patientUhId?: string;
  patientDob?: string | null;
  patientGender?: 'male' | 'female' | 'other' | 'unknown';
  abhaNumber?: string | null;
  practitionerId?: string;
  practitionerName?: string;
  regNo?: string | null;
  organizationName?: string;
  tokenNo?: number;
  requesterPublicKey?: string;
  requesterNonce?: string;
  senderPrivateKey?: string;
  senderPublicKey?: string;
  senderNonce?: string;
}

export function buildAbdmBundle(input: AbdmBundleInput) {
  const patientReference = `Patient/${input.patientId}`;
  const encounterReference = `Encounter/${input.visitId}`;
  const practitionerReference = `Practitioner/${input.practitionerId ?? input.visitId}`;
  const organizationReference = `Organization/${input.tenantCode}`;
  const resource = (profile: string, value: Record<string, unknown>) => ({
    fullUrl: `urn:uuid:${profile.toLowerCase()}-${input.visitId}`,
    resource: { meta: { profile: [`${NRCES_PROFILE}/${profile}`] }, ...value },
  });
  const signedMedications = input.medications?.length ? input.medications : [];
  const medicationReferences = signedMedications.map((_, index) => `urn:uuid:medicationrequest-${input.visitId}-${index + 1}`);
  const document = (profile: string, title: string) => ({
    resource: {
      resourceType: 'Bundle',
      type: 'document',
      meta: { profile: [`${NRCES_PROFILE}/${profile}`] },
      entry: [{
        fullUrl: `urn:uuid:${profile.toLowerCase()}-composition-${input.visitId}`,
        resource: {
          resourceType: 'Composition',
          status: 'final',
          type: { coding: [{ system: `${NRCES_PROFILE}/DocumentType`, code: profile, display: title }] },
          subject: { reference: patientReference },
          encounter: { reference: encounterReference },
          author: [{ reference: practitionerReference }],
          section: [
            { title: 'Consultation', code: { text: 'Consultation note' }, entry: [{ reference: encounterReference }] },
            ...(medicationReferences.length > 0
              ? [{ title: 'Medications', code: { text: 'Medication list' }, entry: medicationReferences.map(reference => ({ reference })) }]
              : []),
          ],
        },
      }],
    },
  });
  const bundle = {
    resourceType: 'Bundle',
    type: 'collection',
    meta: {
      profile: ['https://hl7.org/fhir/R4/Bundle.html'],
      tag: [{ system: 'https://ndhm.gov.in/fhir/tag', code: 'ABDM_M2', display: 'ABDM M2 care context' }],
    },
    identifier: { system: 'https://clinic.local/abdm/consent', value: input.consentArtefactId },
    timestamp: new Date().toISOString(),
    language: input.language,
    entry: [
      resource('Patient', {
        resourceType: 'Patient',
        identifier: [
          ...(input.abhaNumber ? [{ system: 'https://healthid.ndhm.gov.in', value: input.abhaNumber }] : []),
          { system: 'https://clinic.local/uhid', value: input.patientUhId ?? input.patientId },
        ],
        name: [{ text: input.patientName ?? 'Synthetic patient' }],
        gender: input.patientGender ?? 'unknown',
        ...(input.patientDob ? { birthDate: input.patientDob } : {}),
      }),
      resource('Practitioner', {
        resourceType: 'Practitioner',
        identifier: input.regNo ? [{ system: 'https://www.nmc.org.in', value: input.regNo }] : [],
        name: [{ text: input.practitionerName ?? 'Synthetic practitioner' }],
      }),
      resource('Organization', {
        resourceType: 'Organization',
        identifier: [{ system: 'https://clinic.local/tenant', value: input.tenantCode }],
        name: input.organizationName ?? `${input.tenantCode} Clinic`,
      }),
      resource('Encounter', {
        resourceType: 'Encounter',
        identifier: [
          { system: 'https://clinic.local/visit', value: input.visitId },
          ...(input.tokenNo === undefined ? [] : [{ system: 'https://clinic.local/token', value: String(input.tokenNo) }]),
        ],
        status: 'finished',
        class: { system: 'http://terminology.hl7.org/CodeSystem/v3-ActCode', code: 'AMB', display: 'ambulatory' },
        subject: { reference: patientReference },
        participant: [{ individual: { reference: practitionerReference } }],
        serviceProvider: { reference: organizationReference },
      }),
      ...signedMedications.map((medication, index) => {
        const dosageText = [medication.dose, medication.frequency, medication.duration, medication.instructions]
          .map(part => part?.trim())
          .filter(Boolean)
          .join(', ');
        const route = medication.route?.trim();
        const hasDosage = Boolean(dosageText || route);
        return {
          fullUrl: medicationReferences[index],
          resource: {
            meta: { profile: [`${NRCES_PROFILE}/MedicationRequest`] },
            resourceType: 'MedicationRequest',
            status: 'completed',
            intent: 'order',
            medicationCodeableConcept: { text: medication.display_name },
            subject: { reference: patientReference },
            encounter: { reference: encounterReference },
            requester: { reference: practitionerReference },
            ...(hasDosage ? {
              dosageInstruction: [{
                ...(dosageText ? { text: dosageText } : {}),
                ...(route ? { route: { text: route } } : {}),
              }],
            } : {}),
          },
        };
      }),
      document('OPConsultRecord', 'OP Consult Record'),
      document('PrescriptionRecord', 'Prescription Record'),
    ],
  };
  const careContext = {
    patientReference,
    contextId: input.careContextId,
    display: `${input.tenantCode} OPD visit ${input.visitId}`,
    assessment: input.assessment,
  };
  const canEncrypt = input.requesterPublicKey && input.requesterNonce && input.senderPrivateKey
    && input.senderPublicKey && input.senderNonce;
  const encryptedPayload = canEncrypt ? {
    encryptedContent: encryptFidelius({
      plainText: JSON.stringify({ bundle, careContext }),
      requesterPublicKey: input.requesterPublicKey!,
      requesterNonce: input.requesterNonce!,
      senderPrivateKey: input.senderPrivateKey!,
      senderNonce: input.senderNonce!,
    }),
    keyMaterial: { publicKey: input.senderPublicKey!, nonce: input.senderNonce! },
  } : undefined;
  return {
    bundle,
    careContext,
    fidelius: {
      algorithm: 'AES-256-GCM',
      kdf: 'HKDF-SHA256',
      curve: 'short-weierstrass-curve25519',
      status: 'VALIDATION_PENDING',
    },
    validation: { ig: 'ndhm.in#6.5.0', offline: true },
    ...(encryptedPayload ? { encryptedPayload } : {}),
  };
}
