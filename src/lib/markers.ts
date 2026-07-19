// Canonical marker identity across labs (Quest ALL-CAPS vs Labcorp mixed case,
// method suffixes, count/percent variants). Built from the owner's real panels.

function squash(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

// squashed-raw-name → canonical key. Only genuinely tricky pairs live here;
// generic normalization below handles simple case/punctuation differences.
const ALIASES: Record<string, string> = {
  // CBC
  plateletcount: "platelets",
  whitebloodcellcount: "wbc",
  redbloodcellcount: "rbc",
  basos: "basophilspct",
  basophils: "basophilspct",
  absolutebasophils: "basophilsabs",
  basoabsolute: "basophilsabs",
  basophilsabsolute: "basophilsabs",
  eos: "eosinophilspct",
  eosinophils: "eosinophilspct",
  absoluteeosinophils: "eosinophilsabs",
  eosabsolute: "eosinophilsabs",
  eosinophilsabsolute: "eosinophilsabs",
  lymphs: "lymphocytespct",
  lymphocytes: "lymphocytespct",
  absolutelymphocytes: "lymphocytesabs",
  lymphsabsolute: "lymphocytesabs",
  lymphocytesabsolute: "lymphocytesabs",
  monocytes: "monocytespct",
  absolutemonocytes: "monocytesabs",
  monocytesabsolute: "monocytesabs",
  neutrophils: "neutrophilspct",
  absoluteneutrophils: "neutrophilsabs",
  neutrophilsabsolute: "neutrophilsabs",
  immaturegranulocytes: "immaturegranspct",
  immaturegransabs: "immaturegransabs",
  immaturegranulocytesabsolute: "immaturegransabs",
  // Chem / liver / kidney
  altsgpt: "alt",
  astsgot: "ast",
  ureanitrogenbun: "bun",
  carbondioxidetotal: "co2",
  carbondioxide: "co2",
  bilirubintotal: "bilirubin",
  proteintotal: "totalprotein",
  globulintotal: "globulin",
  albuminglobulinratio: "agratio",
  // Iron
  ironbindcaptibc: "tibc",
  ironbindingcapacity: "tibc",
  saturation: "ironsaturation",
  // Lipids
  hdlcholesterol: "hdl",
  hdlc: "hdl",
  vldlcholesterolcal: "vldl",
  cholesteroltotal: "totalcholesterol",
  nonhdlcholesterol: "nonhdl",
  // Hormones
  testosterone: "testosterone",
  testosteronetotalms: "testosterone",
  testosteronefree: "freetestosterone",
  freetestosteronedirect: "freetestosterone",
  testostfreecalc: "freetestosterone",
  cortisoltotal: "cortisol",
  dheasulfate: "dheas",
  sexhormonebindingglobulin: "shbg",
  sexhormbindingglobserum: "shbg",
  igf1lcms: "igf1",
  insulinlikegrowthfactori: "igf1",
  t3free: "freet3",
  triiodothyroninet3free: "freet3",
  t4free: "freet4",
  t4freedirect: "freet4",
  reverset3serum: "reverset3",
  thyroidperoxidasetpoab: "tpoantibody",
  thyroglobulinantibody: "thyroglobulinantibody",
  // Vitamins / other
  vitamind25ohtotalia: "vitamind",
  vitamind25hydroxy: "vitamind",
  homocysteine: "homocysteine",
  hscrp: "hscrp",
  creactiveproteincardiac: "hscrp",
  psatotal: "psa",
  prostatespecificag: "psa",
};

// canonical key → display label
const LABELS: Record<string, string> = {
  platelets: "Platelets",
  wbc: "White Blood Cells (WBC)",
  rbc: "Red Blood Cells (RBC)",
  basophilspct: "Basophils (%)",
  basophilsabs: "Basophils (Absolute)",
  eosinophilspct: "Eosinophils (%)",
  eosinophilsabs: "Eosinophils (Absolute)",
  lymphocytespct: "Lymphocytes (%)",
  lymphocytesabs: "Lymphocytes (Absolute)",
  monocytespct: "Monocytes (%)",
  monocytesabs: "Monocytes (Absolute)",
  neutrophilspct: "Neutrophils (%)",
  neutrophilsabs: "Neutrophils (Absolute)",
  immaturegranspct: "Immature Granulocytes (%)",
  immaturegransabs: "Immature Granulocytes (Absolute)",
  alt: "ALT",
  ast: "AST",
  bun: "BUN",
  co2: "Carbon Dioxide (CO2)",
  bilirubin: "Bilirubin, Total",
  totalprotein: "Protein, Total",
  globulin: "Globulin",
  agratio: "Albumin/Globulin Ratio",
  tibc: "Iron Binding Capacity (TIBC)",
  ironsaturation: "Iron Saturation (%)",
  hdl: "HDL Cholesterol",
  vldl: "VLDL Cholesterol",
  totalcholesterol: "Cholesterol, Total",
  nonhdl: "Non-HDL Cholesterol",
  testosterone: "Testosterone (Total)",
  freetestosterone: "Free Testosterone",
  cortisol: "Cortisol",
  dheas: "DHEA-Sulfate",
  shbg: "SHBG",
  igf1: "IGF-1",
  freet3: "Free T3",
  freet4: "Free T4",
  reverset3: "Reverse T3",
  tpoantibody: "TPO Antibody",
  thyroglobulinantibody: "Thyroglobulin Antibody",
  vitamind: "Vitamin D (25-OH)",
  homocysteine: "Homocysteine",
  hscrp: "hs-CRP",
  psa: "PSA",
};

export function canonicalizeMarker(rawName: string): { key: string; label: string } {
  let s = squash(rawName);
  // generic method-suffix cleanup before alias lookup
  s = s.replace(/(serum|lcms|ia)$/g, "");
  const key = ALIASES[s] ?? s;
  return { key, label: LABELS[key] ?? rawName };
}
