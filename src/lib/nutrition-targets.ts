// Daily nutrient targets for the Food tab.
//
// Deliberately NOT the FDA RDAs. RDAs are set to prevent deficiency disease
// in 97% of the population — the floor, not the optimum. These targets lean on
// the optimal-intake ranges used in the longevity/performance literature
// (examine.com ranges, upper-quartile observational sweet spots), sized for an
// active adult male. Sodium and iron are "limit" nutrients: the bar warns when
// you go OVER, since excess — not deficiency — is the realistic failure mode.
// Personal logging tool, not medical advice.

export type NutrientTarget = {
  key: string; // matches the unit-suffixed keys in food_logs.micros
  label: string;
  unit: string;
  target: number;
  kind: "target" | "limit";
  rda: string; // what the standard recommendation is, for the comparison line
  note?: string;
};

export const MICRO_TARGETS: NutrientTarget[] = [
  { key: "fiber_g", label: "Fiber", unit: "g", target: 40, kind: "target", rda: "38 g", note: "upper end of the observational cardiovascular sweet spot" },
  { key: "omega3_g", label: "Omega-3 (EPA+DHA)", unit: "g", target: 2.5, kind: "target", rda: "no RDA", note: "2–3 g/day range used in trials; fish-oil servings count" },
  { key: "potassium_mg", label: "Potassium", unit: "mg", target: 4700, kind: "target", rda: "3,400 mg AI", note: "old AI was 4,700 before it was lowered for 'feasibility'" },
  { key: "magnesium_mg", label: "Magnesium", unit: "mg", target: 500, kind: "target", rda: "420 mg", note: "athletes run higher; L-threonate caps count toward it" },
  { key: "calcium_mg", label: "Calcium", unit: "mg", target: 1100, kind: "target", rda: "1,000 mg" },
  { key: "zinc_mg", label: "Zinc", unit: "mg", target: 15, kind: "target", rda: "11 mg", note: "keep under 40; competes with copper" },
  { key: "vitamin_d_mcg", label: "Vitamin D", unit: "mcg", target: 50, kind: "target", rda: "15–20 mcg", note: "= 2,000 IU; the RDA (600–800 IU) barely moves serum levels" },
  { key: "vitamin_c_mg", label: "Vitamin C", unit: "mg", target: 400, kind: "target", rda: "90 mg", note: "plasma saturation plateaus ~200–400 mg" },
  { key: "vitamin_a_mcg", label: "Vitamin A", unit: "mcg RAE", target: 1000, kind: "target", rda: "900 mcg" },
  { key: "vitamin_e_mg", label: "Vitamin E", unit: "mg", target: 18, kind: "target", rda: "15 mg" },
  { key: "vitamin_k_mcg", label: "Vitamin K", unit: "mcg", target: 200, kind: "target", rda: "120 mcg AI", note: "K1 + K2 combined; AI is K1-only thinking" },
  { key: "vitamin_b6_mg", label: "Vitamin B6", unit: "mg", target: 2, kind: "target", rda: "1.3 mg" },
  { key: "vitamin_b12_mcg", label: "Vitamin B12", unit: "mcg", target: 8, kind: "target", rda: "2.4 mcg", note: "cheap insurance; absorption fraction falls as dose rises" },
  { key: "folate_mcg", label: "Folate", unit: "mcg", target: 500, kind: "target", rda: "400 mcg" },
  { key: "selenium_mcg", label: "Selenium", unit: "mcg", target: 100, kind: "target", rda: "55 mcg", note: "toxic above ~400 — more is not better" },
  { key: "choline_mg", label: "Choline", unit: "mg", target: 700, kind: "target", rda: "550 mg AI", note: "eggs are the shortcut; most people run chronically low" },
  { key: "sodium_mg", label: "Sodium", unit: "mg", target: 3500, kind: "limit", rda: "< 2,300 mg", note: "limit, sized up for training sweat losses — bar warns when over" },
  { key: "iron_mg", label: "Iron", unit: "mg", target: 10, kind: "limit", rda: "8 mg", note: "male target ≈ RDA; excess iron accumulates — treat as a ceiling-ish mark" },
];

// Owner-set overrides, stored in user_settings under key "macro_targets".
export type MacroOverrides = Partial<
  Record<"calories" | "protein_g" | "carbs_g" | "fat_g", number>
>;

// Macro targets. Protein defaults to the latest logged bodyweight (1 g/lb —
// the muscle-protein-synthesis plateau); the rest are maintenance estimates.
// Anything the owner sets via chat ("set my carbs to 350") overrides the default.
export function macroTargets(weightLb: number | null, overrides?: MacroOverrides | null) {
  const protein = Math.round(weightLb ?? 175);
  const o = overrides ?? {};
  const ok = (v: unknown): v is number => Number.isFinite(Number(v)) && Number(v) > 0;
  return {
    calories: { label: "Calories", unit: "kcal", target: ok(o.calories) ? Number(o.calories) : 2800 },
    protein_g: { label: "Protein", unit: "g", target: ok(o.protein_g) ? Number(o.protein_g) : protein },
    carbs_g: { label: "Carbs", unit: "g", target: ok(o.carbs_g) ? Number(o.carbs_g) : 300 },
    fat_g: { label: "Fat", unit: "g", target: ok(o.fat_g) ? Number(o.fat_g) : 90 },
  } as const;
}

// Monday-start week in ET: returns YYYY-MM-DD of this week's Monday and the
// 1-based day index (Mon=1 … Sun=7) for pace math.
export function weekContextET(todayStr: string): { monday: string; dayIndex: number } {
  const d = new Date(todayStr + "T12:00:00");
  const jsDay = d.getDay(); // Sun=0
  const dayIndex = jsDay === 0 ? 7 : jsDay;
  const monday = new Date(d.getTime() - (dayIndex - 1) * 86400000).toISOString().slice(0, 10);
  return { monday, dayIndex };
}
