// Pure fee functions. No React, no storage, so they are easy to test.
import { RULES, PROGRAMS, WAIVERS } from "./feeData.js";

const n = (v) => {
  const x = Number(v);
  return Number.isFinite(x) && x > 0 ? x : 0;
};
const round = (x) => Math.round(x);

export const getProgram = (id) => PROGRAMS.find((p) => p.id === id) || PROGRAMS[0];
export const getWaiver = (id) => WAIVERS.find((w) => w.id === id) || WAIVERS[0];

/**
 * Main fee calculation for one trimester.
 * input: { programId, waiverId, normalCr, retakeCr, repeatCr, projectCr, resultCr, extraFee }
 *  - normalCr : fresh courses (waiver applies)
 *  - retakeCr : first-time retake (50% off, no waiver)
 *  - repeatCr : second or later retake (full price, no waiver)
 *  - projectCr: thesis / project / internship (full price, no waiver)
 *  - resultCr : credits of the trimester that earned a result scholarship (cap)
 *  - extraFee : transport / gym fee (paid in the same installments)
 */
export function calcFee(input) {
  const prog = getProgram(input.programId);
  const wv = getWaiver(input.waiverId);
  const normalCr = n(input.normalCr);
  const retakeCr = n(input.retakeCr);
  const repeatCr = n(input.repeatCr);
  const projectCr = n(input.projectCr);
    const extraFee = Math.round(n(input.extraFee));
  const rate = prog.perCredit;

  const totalCr = normalCr + retakeCr + repeatCr + projectCr;
  const trimFee = RULES.trimesterFee + prog.labFee;

  // credits that can actually receive the waiver
  let waivedCr = normalCr;
  if (wv.capByResult && n(input.resultCr) > 0) waivedCr = Math.min(normalCr, n(input.resultCr));

    const normalTuition = Math.round(normalCr * rate);
  const retakeTuition = Math.round(retakeCr * rate * (1 - RULES.retakeDiscount));
  const repeatTuition = Math.round(repeatCr * rate);
  const projectTuition = Math.round(projectCr * rate);
  const grossTuition = normalTuition + retakeTuition + repeatTuition + projectTuition;

  // waiver rules: minimum registered credits, otherwise the scholarship is lost
  const belowMin = wv.pct > 0 && totalCr > 0 && totalCr < RULES.minCredits;
  const active = wv.pct > 0 && !belowMin;
  const waiverAmount = active ? waivedCr * rate * (wv.pct / 100) : 0;
  const trimFeeWaiver = active && wv.allFees ? trimFee : 0;

    // refund for dropped courses: the course tuition minus the waiver on it, times the refund percent
  let refund = 0;
  for (const d of Array.isArray(input.dropped) ? input.dropped : []) {
    const cr = n(d.cr);
    const pct = Math.min(n(d.pct), 100);
    if (!cr || !pct) continue;
    const full = cr * rate * (d.type === "retake" ? 1 - RULES.retakeDiscount : 1);
    const waived = d.type === "normal" && active && normalCr > 0 ? waiverAmount * (cr / normalCr) : 0;
    refund += Math.max(0, full - waived) * (pct / 100);
  }
  refund = round(refund);

  const net = Math.max(0, grossTuition + trimFee + extraFee - waiverAmount - trimFeeWaiver - refund);

  return {
    prog,
    wv,
    totalCr,
    rate,
    trimFee,
    extraFee,
    normalTuition,
    retakeTuition,
    repeatTuition,
    projectTuition,
    grossTuition,
    waiverAmount: round(waiverAmount),
    trimFeeWaiver,
        refund,
    belowMin,
    capped: !!(wv.capByResult && n(input.resultCr) > 0 && n(input.resultCr) < normalCr),
    gross: grossTuition + trimFee + extraFee,
    net: round(net),
  };
}

/**
 * Installment plan.
 * batch "252": Tk 20,000 at registration, then 40/30/30 of the remainder.
 * batch "old": 40/30/30 of the whole amount (assumption, confirm with UIU).
 * Returns rows with the amount of each step and the cumulative amount due by its deadline.
 */
export function buildInstallments(net, batch, dates) {
  const total = Math.round(net);
  const upfront = batch === "252" ? Math.min(RULES.upfront252, total) : 0;
  const rest = Math.max(0, total - upfront);
  const rows = [];
  if (upfront > 0) rows.push({ key: "reg", label: "At registration", amount: upfront, due: null, cumulative: upfront });
  let cum = upfront;
  const lastIdx = RULES.split.length - 1;
  RULES.split.forEach((p, i) => {
    // the last installment takes the remainder, so the parts always add up to the net amount
    const amount = i === lastIdx ? rest - (cum - upfront) : Math.round((rest * p) / 100);
    cum += amount;
    rows.push({
      key: "i" + (i + 1),
      label: ["1st installment", "2nd installment", "3rd installment"][i],
      pct: p,
      amount,
      due: dates[i] || null,
      cumulative: round(cum),
      idx: i,
    });
  });
  return rows;
}

// ---------- Dates ----------
// ISO strings compare correctly as text, so no timezone problems.
export const todayISO = () => {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
};

export const daysBetween = (fromISO, toISO) => {
  const a = Date.parse(fromISO + "T00:00:00Z");
  const b = Date.parse(toISO + "T00:00:00Z");
  return Math.round((b - a) / 86400000);
};

export const fmtDate = (iso) => {
  if (!iso) return "";
  const d = new Date(iso + "T00:00:00Z");
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
};

/**
 * Status of one installment.
 * paidOn: ISO date the student paid (or "" if not paid yet), today: ISO date.
 */
export function installmentStatus(due, paidOn, today) {
  if (!due) return { state: "none", fine: 0 };
  if (paidOn) {
    return paidOn > due ? { state: "late", fine: RULES.fine, days: daysBetween(due, paidOn) } : { state: "ontime", fine: 0 };
  }
  if (today > due) return { state: "overdue", fine: RULES.fine, days: daysBetween(due, today) };
  return { state: "upcoming", fine: 0, days: daysBetween(today, due) };
}

// Late advising: fine if registration date is after the no-fine deadline.
export function advisingStatus(term, regDate) {
  if (!regDate) return { state: "none", fine: 0 };
  if (regDate <= term.advisingEnd) return { state: "ok", fine: 0 };
  if (regDate <= term.lateAdvisingEnd) return { state: "late", fine: RULES.fine };
  return { state: "closed", fine: 0 };
}

// Drop refund status for a given date.
export function dropStatus(term, today) {
  if (today <= term.drop100) return { pct: 100, until: term.drop100 };
  if (today <= term.drop50) return { pct: 50, until: term.drop50 };
  return { pct: 0, until: null };
}

// Plain text summary for copy / share.
export function summaryText(res, rows, termLabel) {
    const f = (x) => "৳" + Math.round(x).toLocaleString("en-IN");
  const lines = [
    `UIU fee estimate (${termLabel})`,
    `${res.prog.name}, ${res.totalCr} credits`,
    `Gross: ${f(res.gross)}`,
    `Waiver (${res.wv.label}): -${f(res.waiverAmount + res.trimFeeWaiver)}`,
        ...(res.refund > 0 ? [`Drop refund: -${f(res.refund)}`] : []),
    `Net payable: ${f(res.net)}`,
    "",
    ...rows.map((r) => `${r.label}: ${f(r.amount)}${r.due ? " (by " + fmtDate(r.due) + ")" : ""}`),
  ];
  return lines.join("\n");
}