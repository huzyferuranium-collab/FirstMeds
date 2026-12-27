/**
 * Patient safety checks at the counter: allergies, pregnancy and age.
 * These are prompts for the pharmacist, not a substitute for professional judgement.
 */
const ALLERGY_RULES = [
  { allergy: /penicillin|amoxicillin|ampicillin/i, product: /amoxicillin|ampicillin|penicillin|augmentin|cloxacillin/i, text: 'is a penicillin' },
  { allergy: /sulfa|sulpha|cotrimoxazole|septrin/i, product: /cotrimoxazole|sulfamethoxazole|septrin|fansidar|sulfadoxine/i, text: 'contains a sulfonamide' },
  { allergy: /nsaid|aspirin|ibuprofen|diclofenac/i, product: /ibuprofen|diclofenac|aspirin|naproxen/i, text: 'is an NSAID' },
  { allergy: /quinine/i, product: /quinine/i, text: 'is quinine' },
];

// Avoid in pregnancy unless a prescriber has decided otherwise.
const PREGNANCY = [
  [/ciprofloxacin/i, 'Ciprofloxacin is not recommended in pregnancy.'],
  [/losartan/i, 'Losartan can harm the unborn baby; refer for an alternative.'],
  [/albendazole|mebendazole/i, 'Deworming tablets should be avoided in the first trimester.'],
  [/emergency contraceptive/i, 'Patient is recorded as pregnant.'],
];

export const parseList = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);
export const isPregnant = (p) => parseList(p.conditions).some((c) => /pregnan/i.test(c));

export function ageYears(dob, at = Date.now()) {
  if (!dob) return null;
  return (at - Date.parse(dob)) / (365.25 * 864e5);
}

/** Returns a list of { product_id, level: 'danger'|'warning', text } for the basket and patient. */
export function safetyWarnings(patient, lines) {
  if (!patient) return [];
  const out = [];
  const allergies = parseList(patient.allergies);
  const age = ageYears(patient.dob);
  for (const l of lines) {
    const label = `${l.name} ${l.generic_name || ''}`;
    for (const a of allergies) {
      const rule = ALLERGY_RULES.find((r) => r.allergy.test(a));
      const hit = rule ? rule.product.test(label) : label.toLowerCase().includes(a.toLowerCase());
      if (hit) out.push({ product_id: l.product_id, level: 'danger', text: `Allergy: patient is allergic to ${a}. ${l.name} ${rule ? rule.text : 'matches this allergy'}.` });
    }
    if (isPregnant(patient)) {
      const p = PREGNANCY.find(([re]) => re.test(label));
      if (p) out.push({ product_id: l.product_id, level: 'danger', text: `Pregnancy: ${p[1]}` });
    }
    if (age != null && age < 12 && /ciprofloxacin/i.test(label)) out.push({ product_id: l.product_id, level: 'warning', text: 'Child under 12: ciprofloxacin is not normally used in children.' });
    if (age != null && age < 1 && /albendazole|mebendazole/i.test(label)) out.push({ product_id: l.product_id, level: 'warning', text: 'Under 1 year: deworming tablets are not given before 12 months.' });
    if (age != null && age < 5 && /tablet|capsule/i.test(l.form || '') && /amoxicillin|paracetamol|ibuprofen/i.test(label) && !/suspension|syrup/i.test(label)) {
      out.push({ product_id: l.product_id, level: 'warning', text: `Child under 5: consider a syrup or suspension instead of ${l.name} tablets.` });
    }
  }
  return out;
}
