// All fee rules and dates live here. Only this file changes between trimesters.
// Source: UIU "Tuition Fees, Scholarships & Waivers" PDF + official academic calendar.

// ---------- Fixed rules (rarely change) ----------
export const RULES = {
  trimesterFee: 6500, // per trimester, added to tuition
  admissionFee: 20000, // one-time at admission, already inside degree totals
  upfront252: 20000, // paid at registration by batch 252 and onwards
  split: [40, 30, 30], // installment percentages
  fine: 500, // per late installment / late advising
  retakeDiscount: 0.5, // first retake only
  minCredits: 9, // minimum registered credits to keep a scholarship or waiver
  minGpaScholarship: 3.5, // typical GPA needed to continue a scholarship
};

// ---------- Programs ----------
// waivableCredits = credits that can receive a waiver (project/thesis/internship credits are excluded).
// Derived from the PDF totals: (noWaiverTotal - waiver50Total) / 0.5 / perCredit.
// labFee = per trimester, already inside the PDF degree totals.
// degree totals are copied from the PDF table (Tk).
export const PROGRAMS = [
  { id: "bscse", name: "BSCSE", credits: 141, perCredit: 6500, waivableCredits: 135, labFee: 0, degree: { none: 1014500, w25: 795125, w50: 575750 } },
  { id: "bsds", name: "BSDS", credits: 138, perCredit: 6500, waivableCredits: 132, labFee: 0, degree: { none: 995000, w25: 780500, w50: 566000 } },
  { id: "bseee", name: "BSEEE", credits: 140, perCredit: 6500, waivableCredits: 134, labFee: 0, degree: { none: 1008000, w25: 790250, w50: 572500 } },
  { id: "bsce", name: "BSc Civil", credits: 151.5, perCredit: 6500, waivableCredits: 145.5, labFee: 0, degree: { none: 1082750, w25: 846312.5, w50: 609875 } },
  { id: "bba", name: "BBA", credits: 125, perCredit: 6500, waivableCredits: 122, labFee: 0, degree: { none: 910500, w25: 712250, w50: 514000 } },
  { id: "bbaais", name: "BBA in AIS", credits: 125, perCredit: 6500, waivableCredits: 122, labFee: 0, degree: { none: 910500, w25: 712250, w50: 514000 } },
  { id: "bseco", name: "BSECO", credits: 122, perCredit: 6500, waivableCredits: 119, labFee: 0, degree: { none: 891000, w25: 697625, w50: 504250 } },
  { id: "bsseds", name: "BSSEDS", credits: 123, perCredit: 6500, waivableCredits: 117, labFee: 0, degree: { none: 897500, w25: 707375, w50: 517250 } },
  { id: "baeng", name: "BA English", credits: 123, perCredit: 5525, waivableCredits: 120, labFee: 0, degree: { none: 777575, w25: 611825, w50: 446075 } },
  { id: "bssmsj", name: "BSSMSJ", credits: 130, perCredit: 5525, waivableCredits: 127, labFee: 0, degree: { none: 816250, w25: 640831.3, w50: 465412.5 } },
  { id: "bsbge", name: "BSBGE", credits: 140, perCredit: 6500, waivableCredits: 138, labFee: 2000, degree: { none: 1032000, w25: 807750, w50: 583500 } },
];

// ---------- Scholarships / waivers (undergraduate) ----------
// pct: waiver rate on tuition. allFees: also covers the trimester fee.
// capByResult: Top-10% type, waiver only covers credits equal to the result trimester credits.
export const WAIVERS = [
  { id: "none", label: "No waiver", pct: 0 },
    { id: "hsc50", label: "Admission scholarship 50%", pct: 50 },
  { id: "hsc25", label: "Admission scholarship 25%", pct: 25 },
  { id: "top100", label: "Result scholarship 100% (top 2%)", pct: 100, capByResult: true },
  { id: "top50", label: "Result scholarship 50% (next 4%)", pct: 50, capByResult: true },
  { id: "top25", label: "Result scholarship 25% (next 4%)", pct: 25, capByResult: true },
  { id: "prog100", label: "Programmer scholarship 100% (top 10)", pct: 100 },
  { id: "prog75", label: "Programmer scholarship 75% (11th to 30th)", pct: 75 },
  { id: "prog50", label: "Programmer scholarship 50% (qualified)", pct: 50 },
  { id: "diploma", label: "Diploma holder scholarship 25%", pct: 25 },
  { id: "region", label: "Underdeveloped region waiver 100% (tuition + other fees)", pct: 100, allFees: true },
  { id: "ff", label: "Freedom fighter's child 100% (tuition + other fees)", pct: 100, allFees: true },
  { id: "ethnic", label: "Ethnic / tribal group waiver 25%", pct: 25 },
  { id: "disMod", label: "Disability waiver 25% (moderate)", pct: 25 },
  { id: "disSev", label: "Disability waiver 50% (severe)", pct: 50 },
  { id: "sibling", label: "Sibling / spouse waiver 20%", pct: 20 },
  { id: "alumniSib", label: "Sibling of UIU alumni 20%", pct: 20 },
  { id: "empFam", label: "UIU employee family waiver 40%", pct: 40 },
];

// ---------- Trimester dates (change every trimester) ----------
// All dates are ISO "YYYY-MM-DD". Add a new object at the END for each new trimester.
export const TERMS = [
  {
    id: "fall26",
    label: "Fall 2026",
    advisingEnd: "2026-10-26", // last day of advising without fine
    lateAdvisingEnd: "2026-11-09", // last day of advising with fine
    drop100: "2026-10-31", // last day for 100% adjustable refund
    drop50: "2026-11-09", // last day for 50% adjustable refund
    withdrawal: "2026-12-23", // last day of course withdrawal
    installments: ["2026-11-22", "2026-12-15", "2027-01-13"], // 1st, 2nd, 3rd
    classesBegin: "2026-10-27",
    midterm: "2026-12-05",
    finalExam: "2027-01-25",
  },
];