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

  let waivedCr = normalCr;
  if (wv.capByResult && n(input.resultCr) > 0) waivedCr = Math.min(normalCr, n(input.resultCr));

  const normalTuition = Math.round(normalCr * rate);
  const retakeTuition = Math.round(retakeCr * rate * (1 - RULES.retakeDiscount));
  const repeatTuition = Math.round(repeatCr * rate);
  const projectTuition = Math.round(projectCr * rate);
  const grossTuition = normalTuition + retakeTuition + repeatTuition + projectTuition;

  const belowMin = wv.pct > 0 && totalCr > 0 && totalCr < RULES.minCredits;
  const active = wv.pct > 0 && !belowMin;
  const waiverAmount = active ? waivedCr * rate * (wv.pct / 100) : 0;
  const trimFeeWaiver = active && wv.allFees ? trimFee : 0;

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

  // whole taka only; the waiver is rounded down once so that gross - waiver - refund = net exactly
  const waiverTk = Math.floor(waiverAmount + 1e-6);
  const net = Math.max(0, grossTuition + trimFee + extraFee - waiverTk - trimFeeWaiver - refund);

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
    waiverAmount: waiverTk,
    trimFeeWaiver,
    refund,
    belowMin,
    capped: !!(wv.capByResult && n(input.resultCr) > 0 && n(input.resultCr) < normalCr),
    gross: grossTuition + trimFee + extraFee,
    net: round(net),
  };
}

// ---------- Dates ----------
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
 */
export function installmentStatus(due, paidOn, today) {
  if (!due) return { state: "none", fine: 0 };
  if (paidOn) {
    return paidOn > due ? { state: "late", fine: RULES.fine, days: daysBetween(due, paidOn) } : { state: "ontime", fine: 0 };
  }
  // no payment date entered: never charge a fine, only show that the date has passed
  if (today > due) return { state: "overdue", fine: 0, days: daysBetween(due, today) };
  return { state: "upcoming", fine: 0, days: daysBetween(today, due) };
}

/**
 * Installment plan.
 * - Each row is a share of what is still left to schedule.
 * - An unpaid row keeps its scheduled amount; a paid row uses the amount really paid,
 *   so any extra or shortfall moves to the later rows.
 * - A late fine on the 1st or 2nd installment moves to the later rows.
 *   A late fine on the last installment is added to that row.
 */
export function buildInstallments(net, batch, dates, opts = {}) {
  const { paid = [], paidAmt = [], regPaid = "", advisingFine = 0, today = todayISO() } = opts;
  const entered = (v) => v !== "" && v !== null && v !== undefined;
  const baseTotal = Math.round(net + n(advisingFine));
  const rows = [];

  let toPlan = baseTotal; // amount not yet given to any row
  let totalPaid = 0;
  let lateFine = 0;

  if (batch === "252") {
    const regDue = Math.min(RULES.upfront252, baseTotal);
    const actualRegPaid = entered(regPaid) ? round(n(regPaid)) : 0;
    totalPaid += actualRegPaid;
    toPlan -= entered(regPaid) ? actualRegPaid : regDue;
    rows.push({
      key: "reg",
      label: "At registration",
      amount: regDue,
      paidAmount: actualRegPaid,
      due: null,
      status: null,
    });
  }

  const split = RULES.split;
  const lastIdx = split.length - 1;

  split.forEach((p, i) => {
    const due = dates[i] || null;
    const paidOn = paid[i] || "";
    const st = installmentStatus(due, paidOn, today);
    const isLast = i === lastIdx;

    const remWeight = split.slice(i).reduce((a, b) => a + b, 0);
    const amount = Math.max(0, isLast ? toPlan + st.fine : Math.ceil((toPlan * p) / remWeight));

    const hasCustomAmt = entered(paidAmt[i]);
    const isPaid = Boolean(paidOn || hasCustomAmt);
    // typed amount wins; a date without an amount means the scheduled amount was paid
    const actualPaid = hasCustomAmt ? round(n(paidAmt[i])) : paidOn ? amount : 0;

    totalPaid += actualPaid;
    lateFine += st.fine;
    toPlan -= isPaid ? actualPaid : amount;
    if (!isLast) toPlan += st.fine;

    rows.push({
      key: "i" + (i + 1),
      label: ["1st installment", "2nd installment", "3rd installment"][i],
      pct: p,
      amount,
      paidAmount: actualPaid,
      isPaid,
      due,
      idx: i,
      status: st,
    });
  });

  const totalFine = Math.round(n(advisingFine)) + lateFine;
  return {
    rows,
    totalPaid: round(totalPaid),
    totalFine: round(totalFine),
    payable: round(net + totalFine),
    remaining: Math.max(0, round(baseTotal + lateFine - totalPaid)),
  };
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
export function summaryText(res, plan, termLabel) {
  const f = (x) => "৳" + Math.round(x).toLocaleString("en-IN");
  const rows = Array.isArray(plan) ? plan : plan.rows;
  const totalFine = Array.isArray(plan) ? 0 : plan.totalFine;
  const payable = Array.isArray(plan) ? res.net : plan.payable;
  const totalPaid = Array.isArray(plan) ? 0 : plan.totalPaid;
  const remaining = Array.isArray(plan) ? res.net : plan.remaining;

  const lines = [
    `UIU fee estimate (${termLabel})`,
    `${res.prog.name}, ${res.totalCr} credits`,
    `Gross: ${f(res.gross)}`,
    `Waiver (${res.wv.label}): -${f(res.waiverAmount + res.trimFeeWaiver)}`,
    ...(res.refund > 0 ? [`Drop refund: -${f(res.refund)}`] : []),
    ...(totalFine > 0 ? [`Late fine: +${f(totalFine)}`] : []),
    `Net payable: ${f(payable)}`,
    ...(totalPaid > 0 ? [`Total paid: ${f(totalPaid)}`, `Remaining due: ${f(remaining)}`] : []),
    "",
    ...rows.map((r) => {
      const paidNote = r.paidAmount > 0 ? ` · Paid ${f(r.paidAmount)}` : "";
      return `${r.label}: ${f(r.amount)}${r.due ? " (by " + fmtDate(r.due) + ")" : ""}${paidNote}`;
    }),
  ];
  return lines.join("\n");
}