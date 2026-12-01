export interface Icd10Code {
  code: string;
  system: "ICD-10";
  display: string;
  category: string;
}

export const CURATED_ICD10_CATALOG: Icd10Code[] = [
  { code: "E11.9", system: "ICD-10", display: "Type 2 diabetes mellitus without complications", category: "Endocrine" },
  { code: "E11.65", system: "ICD-10", display: "Type 2 diabetes mellitus with hyperglycemia", category: "Endocrine" },
  { code: "O24.419", system: "ICD-10", display: "Gestational diabetes mellitus in pregnancy", category: "Endocrine / OBG" },
  { code: "I10", system: "ICD-10", display: "Essential (primary) hypertension", category: "Cardiology" },
  { code: "I25.10", system: "ICD-10", display: "Atherosclerotic heart disease of native coronary artery", category: "Cardiology" },
  { code: "E78.5", system: "ICD-10", display: "Hyperlipidemia, unspecified", category: "Metabolic" },
  { code: "E03.9", system: "ICD-10", display: "Hypothyroidism, unspecified", category: "Endocrine" },
  { code: "J06.9", system: "ICD-10", display: "Acute upper respiratory infection, unspecified", category: "General OPD" },
  { code: "J45.909", system: "ICD-10", display: "Unspecified asthma, uncomplicated", category: "Pulmonology" },
  { code: "K21.9", system: "ICD-10", display: "Gastro-esophageal reflux disease without esophagitis", category: "GI" },
  { code: "A09", system: "ICD-10", display: "Infectious gastroenteritis and colitis", category: "General OPD" },
  { code: "N39.0", system: "ICD-10", display: "Urinary tract infection, site not specified", category: "General OPD" },
  { code: "D50.9", system: "ICD-10", display: "Iron deficiency anemia, unspecified", category: "Hematology" },
  { code: "M54.5", system: "ICD-10", display: "Low back pain", category: "Orthopedics" },
];

export interface ClinicalTemplate {
  id: string;
  name: string;
  specialty: string;
  subjective: string;
  objective: string;
  assessment: string;
  plan: string;
  defaultIcd10: string;
  suggestedRx: Array<{
    display: string;
    dose: string;
    route: string;
    frequency: string;
    duration_days: number;
    quantity: number;
    schedule_class: "OTC" | "H" | "H1" | "X";
  }>;
}

export const CLINICAL_TEMPLATES: ClinicalTemplate[] = [
  {
    id: "dm2-followup",
    name: "Type 2 Diabetes Follow-Up",
    specialty: "Endocrinology",
    subjective: "Routine glycemic follow-up. Review SMBG/CGM log, hypoglycemia episodes, foot numbness, diet adherence.",
    objective: "Vitals reviewed. Foot monofilament intact, no pedal edema.",
    assessment: "Type 2 diabetes mellitus — evaluate HbA1c & renal function.",
    plan: "Continue OHA + medical nutrition therapy; order Fasting/PPBS, HbA1c, Urine ACR, Creatinine/eGFR. Follow-up in 4 weeks.",
    defaultIcd10: "E11.9",
    suggestedRx: [
      {
        display: "METFORMIN HYDROCHLORIDE 500mg SR (Tab)",
        dose: "500 mg",
        route: "ORAL",
        frequency: "1-0-1 After Food",
        duration_days: 30,
        quantity: 60,
        schedule_class: "H",
      },
    ],
  },
  {
    id: "htn-opd",
    name: "Essential Hypertension",
    specialty: "Cardiology / General",
    subjective: "BP follow-up; denies chest pain, dyspnea, orthopnea, or blurring of vision.",
    objective: "Sitting & standing BP recorded; CVS S1 S2 normal, lungs clear.",
    assessment: "Essential primary hypertension.",
    plan: "Low-sodium DASH diet (<5g/day), home BP log twice weekly, check serum K+ & creatinine.",
    defaultIcd10: "I10",
    suggestedRx: [
      {
        display: "TELMISARTAN 40mg (Tab)",
        dose: "40 mg",
        route: "ORAL",
        frequency: "1-0-0 Morning",
        duration_days: 30,
        quantity: 30,
        schedule_class: "H",
      },
    ],
  },
  {
    id: "uri-general",
    name: "Acute Viral URI",
    specialty: "General OPD",
    subjective: "Fever, rhinorrhea, sore throat x 2 days; no dyspnea or hemoptysis.",
    objective: "Pharynx mildly congested, chest clear bilateral air entry equal.",
    assessment: "Acute upper respiratory tract infection (likely viral).",
    plan: "Hydration, steam inhalation, warm saline gargles. Return if high fever >3 days or breathlessness.",
    defaultIcd10: "J06.9",
    suggestedRx: [
      {
        display: "PARACETAMOL 650mg (Tab)",
        dose: "650 mg",
        route: "ORAL",
        frequency: "SOS (max 3/day)",
        duration_days: 5,
        quantity: 10,
        schedule_class: "OTC",
      },
    ],
  },
];
