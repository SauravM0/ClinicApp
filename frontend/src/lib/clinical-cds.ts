import type { AllergyStatus, ConsultationAllergy, ConsultationMedication } from "./types";

export interface CdsAlert {
  id: string;
  severity: "CRITICAL" | "HIGH" | "MODERATE";
  category: "ALLERGY" | "DDI" | "DUPLICATE" | "REGULATORY";
  title: string;
  detail: string;
}

export interface News2Input {
  rr?: number;
  spo2?: number;
  onOxygen?: boolean;
  sbp?: number;
  pulse?: number;
  tempF?: number;
  avpu?: "A" | "V" | "P" | "U";
}

export interface News2Result {
  score: number;
  band: "LOW" | "LOW_MEDIUM" | "MEDIUM" | "HIGH";
  hasSingleRedScore: boolean;
  guidance: string;
}

const ALLERGY_CLASS_MAP: Array<{ triggers: string[]; drugs: string[]; label: string }> = [
  {
    label: "Beta-Lactam / Penicillin",
    triggers: ["penicillin", "amoxicillin", "ampicillin", "augmentin", "beta-lactam", "piperacillin"],
    drugs: ["amoxicillin", "ampicillin", "augmentin", "clavulanate", "piperacillin", "tazobactam", "cephalexin", "cefixime", "ceftriaxone", "cefuroxime"],
  },
  {
    label: "Sulfa / Sulfonamide",
    triggers: ["sulfa", "sulfamethoxazole", "cotrimoxazole", "bactrim", "sulfonamide"],
    drugs: ["sulfamethoxazole", "trimethoprim", "cotrimoxazole", "furosemide", "celecoxib", "glimepiride"],
  },
  {
    label: "NSAID / Salicylate",
    triggers: ["nsaid", "ibuprofen", "diclofenac", "aspirin", "naproxen", "aceclofenac", "ketorolac"],
    drugs: ["ibuprofen", "diclofenac", "aspirin", "naproxen", "aceclofenac", "piroxicam", "ketorolac", "mefenamic"],
  },
  {
    label: "Fluoroquinolone",
    triggers: ["ciprofloxacin", "levofloxacin", "ofloxacin", "moxifloxacin", "quinolone"],
    drugs: ["ciprofloxacin", "levofloxacin", "ofloxacin", "moxifloxacin", "norfloxacin"],
  },
  {
    label: "Macrolide",
    triggers: ["azithromycin", "erythromycin", "clarithromycin", "macrolide"],
    drugs: ["azithromycin", "erythromycin", "clarithromycin", "roxithromycin"],
  },
];

const DDI_RULES: Array<{
  groupA: string[];
  groupB: string[];
  severity: CdsAlert["severity"];
  title: string;
  detail: string;
}> = [
  {
    groupA: ["ibuprofen", "diclofenac", "aceclofenac", "naproxen", "ketorolac", "aspirin"],
    groupB: ["warfarin", "apixaban", "rivaroxaban", "clopidogrel", "heparin", "enoxaparin"],
    severity: "CRITICAL",
    title: "Major GI Bleeding Risk (NSAID / Antiplatelet + Anticoagulant)",
    detail: "Co-prescribing NSAIDs with anticoagulants or dual antiplatelets markedly increases upper GI hemorrhage risk. Add gastroprotection or switch to paracetamol.",
  },
  {
    groupA: ["telmisartan", "losartan", "enalapril", "ramipril", "lisinopril", "valsartan"],
    groupB: ["ibuprofen", "diclofenac", "aceclofenac", "naproxen", "ketorolac", "spironolactone"],
    severity: "HIGH",
    title: "Nephrotoxicity / Hyperkalemia Risk (ARB/ACEi + NSAID or K+ Sparing)",
    detail: "Monitor serum creatinine and potassium; concurrent NSAID therapy attenuates antihypertensive effect and risks acute kidney injury.",
  },
  {
    groupA: ["alprazolam", "clonazepam", "diazepam", "lorazepam"],
    groupB: ["tramadol", "morphine", "codeine", "oxycodone", "pregabalin", "gabapentin"],
    severity: "HIGH",
    title: "Schedule H1/X CNS & Respiratory Depression Warning",
    detail: "Benzodiazepine combined with opioids or gabapentinoids increases profound sedation risk. Document explicit counseling and shortest duration.",
  },
  {
    groupA: ["azithromycin", "clarithromycin", "levofloxacin", "ondansetron"],
    groupB: ["amiodarone", "haloperidol", "quetiapine", "fluconazole", "amitriptyline"],
    severity: "MODERATE",
    title: "Additive QT Prolongation Caution",
    detail: "Combined QT-prolonging agents may trigger torsades de pointes in susceptible patients; check baseline ECG/electrolytes.",
  },
  {
    groupA: ["metformin"],
    groupB: ["furosemide", "diclofenac", "ibuprofen", "aceclofenac"],
    severity: "MODERATE",
    title: "Metformin Renal Function Caution",
    detail: "With concurrent loop diuretics or NSAIDs in dehydration, verify eGFR before high-dose metformin to mitigate lactic acidosis risk.",
  },
];

const SCHEDULE_H1_KEYWORDS = ["alprazolam", "clonazepam", "diazepam", "tramadol", "cefixime", "azithromycin", "levofloxacin", "ceftriaxone", "oseltamivir"];

/** Deterministic clinical safety check for drug-allergy cross-reactivity, DDIs, duplicates & Schedule H1 alerts. */
export function evaluateMedicationSafety(
  medications: ConsultationMedication[],
  allergyStatus: AllergyStatus,
  allergies: ConsultationAllergy[]
): CdsAlert[] {
  const alerts: CdsAlert[] = [];
  const activeMeds = medications
    .map((m) => m.display_name.trim())
    .filter(Boolean);
  const medLower = activeMeds.map((m) => m.toLowerCase());

  if (allergyStatus === "KNOWN" && allergies.length > 0) {
    for (const al of allergies) {
      const sub = al.substance.trim().toLowerCase();
      if (!sub) continue;

      for (const m of activeMeds) {
        if (m.toLowerCase().includes(sub)) {
          alerts.push({
            id: `allergy-direct-${sub}-${m}`,
            severity: "CRITICAL",
            category: "ALLERGY",
            title: `Direct Allergy Match: ${m}`,
            detail: `Patient has documented allergy to "${al.substance}"${al.severity ? ` (${al.severity})` : ""}.`,
          });
        }
      }

      for (const grp of ALLERGY_CLASS_MAP) {
        if (grp.triggers.some((t) => sub.includes(t))) {
          for (const m of activeMeds) {
            const ml = m.toLowerCase();
            if (grp.drugs.some((d) => ml.includes(d)) && !ml.includes(sub)) {
              alerts.push({
                id: `allergy-class-${grp.label}-${m}`,
                severity: "HIGH",
                category: "ALLERGY",
                title: `${grp.label} Cross-Reactivity Warning: ${m}`,
                detail: `Documented allergy to "${al.substance}" may cross-react within the ${grp.label} class.`,
              });
            }
          }
        }
      }
    }
  }

  for (const rule of DDI_RULES) {
    const matchA = activeMeds.find((m) => rule.groupA.some((g) => m.toLowerCase().includes(g)));
    const matchB = activeMeds.find((m) => rule.groupB.some((g) => m.toLowerCase().includes(g)));
    if (matchA && matchB && matchA !== matchB) {
      alerts.push({
        id: `ddi-${rule.title}-${matchA}-${matchB}`,
        severity: rule.severity,
        category: "DDI",
        title: `${rule.title}: ${matchA} + ${matchB}`,
        detail: rule.detail,
      });
    }
  }

  const seenFirstTokens = new Set<string>();
  for (const m of medLower) {
    const firstWord = m.split(/[\s(]/)[0];
    if (firstWord.length > 3) {
      if (seenFirstTokens.has(firstWord)) {
        alerts.push({
          id: `dup-${firstWord}`,
          severity: "MODERATE",
          category: "DUPLICATE",
          title: `Potential Duplicate Agent: ${firstWord.toUpperCase()}`,
          detail: "Multiple rows appear to contain the same active molecule. Verify intentional split dosing.",
        });
      }
      seenFirstTokens.add(firstWord);
    }
  }

  for (const m of activeMeds) {
    if (SCHEDULE_H1_KEYWORDS.some((kw) => m.toLowerCase().includes(kw))) {
      alerts.push({
        id: `h1-${m}`,
        severity: "MODERATE",
        category: "REGULATORY",
        title: `Schedule H1 Register Required: ${m}`,
        detail: "Dispensing requires patient address capture and 3-year Schedule H1 log under Drugs & Cosmetics Rules.",
      });
    }
  }

  const seenIds = new Set<string>();
  return alerts.filter((a) => {
    if (seenIds.has(a.id)) return false;
    seenIds.add(a.id);
    return true;
  });
}

/** Calculates NHS/RCP NEWS2 score (0-20) from routine clinical observations. */
export function calculateNews2(input: News2Input): News2Result {
  let score = 0;
  let hasSingleRedScore = false;
  const add = (pts: number) => {
    score += pts;
    if (pts === 3) hasSingleRedScore = true;
  };

  if (typeof input.rr === "number" && Number.isFinite(input.rr) && input.rr > 0) {
    if (input.rr <= 8 || input.rr >= 25) add(3);
    else if (input.rr >= 21) add(2);
    else if (input.rr <= 11) add(1);
  }

  if (typeof input.spo2 === "number" && Number.isFinite(input.spo2) && input.spo2 > 0) {
    if (input.spo2 <= 91) add(3);
    else if (input.spo2 <= 93) add(2);
    else if (input.spo2 <= 95) add(1);
  }

  if (input.onOxygen) {
    score += 2;
  }

  if (typeof input.sbp === "number" && Number.isFinite(input.sbp) && input.sbp > 0) {
    if (input.sbp <= 90 || input.sbp >= 220) add(3);
    else if (input.sbp <= 100) add(2);
    else if (input.sbp <= 110) add(1);
  }

  if (typeof input.pulse === "number" && Number.isFinite(input.pulse) && input.pulse > 0) {
    if (input.pulse <= 40 || input.pulse >= 131) add(3);
    else if (input.pulse >= 111) add(2);
    else if (input.pulse <= 50 || input.pulse >= 91) add(1);
  }

  if (typeof input.tempF === "number" && Number.isFinite(input.tempF) && input.tempF > 50) {
    const c = ((input.tempF - 32) * 5) / 9;
    if (c <= 35.0) add(3);
    else if (c >= 39.1) add(2);
    else if (c <= 36.0 || c >= 38.1) add(1);
  }

  if (input.avpu && input.avpu !== "A") {
    add(3);
  }

  if (score >= 7) {
    return {
      score,
      band: "HIGH",
      hasSingleRedScore,
      guidance: "HIGH RISK (NEWS2 >=7): Urgent continuous monitoring & critical care escalation.",
    };
  }
  if (score >= 5) {
    return {
      score,
      band: "MEDIUM",
      hasSingleRedScore,
      guidance: "MEDIUM RISK (NEWS2 5-6): Prompt clinician review within 30 minutes.",
    };
  }
  if (hasSingleRedScore) {
    return {
      score,
      band: "LOW_MEDIUM",
      hasSingleRedScore,
      guidance: "RED PARAMETER (score 3 in 1 vital): Ward-level urgent assessment required.",
    };
  }
  return {
    score,
    band: "LOW",
    hasSingleRedScore,
    guidance: "LOW RISK (NEWS2 0-4): Routine monitoring schedule.",
  };
}

export const QUICK_OPD_DRUGS: Array<ConsultationMedication> = [
  {
    display_name: "PARACETAMOL 650mg (Tab)",
    dose: "650 mg",
    route: "ORAL",
    frequency: "1-1-1 After Food",
    duration: "5 days",
    instructions: "Take after meals; max 3g/day",
  },
  {
    display_name: "AMOXICILLIN + CLAVULANATE 625mg (Tab)",
    dose: "625 mg",
    route: "ORAL",
    frequency: "1-0-1 After Food",
    duration: "5 days",
    instructions: "Complete full antibiotic course",
  },
  {
    display_name: "PANTOPRAZOLE 40mg (Tab)",
    dose: "40 mg",
    route: "ORAL",
    frequency: "1-0-0 Empty Stomach",
    duration: "14 days",
    instructions: "30 minutes before breakfast",
  },
  {
    display_name: "AZITHROMYCIN 500mg (Tab)",
    dose: "500 mg",
    route: "ORAL",
    frequency: "1-0-0 After Food",
    duration: "3 days",
    instructions: "Schedule H1 antibiotic",
  },
  {
    display_name: "DICLOFENAC 50mg (Tab)",
    dose: "50 mg",
    route: "ORAL",
    frequency: "1-0-1 After Food",
    duration: "3 days",
    instructions: "Take with food; avoid if renal/ulcer history",
  },
];

export function maskPhoneNumber(phone?: string | null): string {
  if (!phone) return "Protected";
  const clean = phone.trim();
  if (clean.length <= 4) return "••••";
  return `${clean.slice(0, 3)}${"•".repeat(Math.max(4, clean.length - 7))}${clean.slice(-4)}`;
}

export function maskAbhaNumber(abha?: string | null): string {
  if (!abha) return "—";
  const digits = abha.replace(/\D/g, "");
  if (digits.length < 4) return "••••";
  return `XX-XXXX-XXXX-${digits.slice(-4)}`;
}

export function buildWhatsAppDeepLink(phone: string | null | undefined, message: string): string {
  const digits = (phone || "").replace(/\D/g, "");
  const encoded = encodeURIComponent(message);
  return digits ? `https://wa.me/${digits}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}
