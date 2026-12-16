import { useEffect, useMemo, useState } from "react";
import Icon from "./Icon.jsx";
import { useEscape, useLocalStorage } from "./utils.js";
import { playTick } from "./sound.js";
import { BY, RUNNING } from "./graduation.js";
import { getProgramCourseMap } from "./programCourses.js";
import { RULES, PROGRAMS, WAIVERS, TERMS } from "./feeData.js";
import {
  calcFee,
  buildInstallments,
  advisingStatus,
  dropStatus,
  todayISO,
  fmtDate,
  summaryText,
} from "./feeCalc.js";
import FeeSelect from "./FeeSelect.jsx";
import CoursePicker from "./CoursePicker.jsx";
import "./FeeCalculator.css";

const DEFAULTS = {
  term: TERMS[TERMS.length - 1].id,
  program: "bscse",
  batch: "old", // "old" = batch 251 and earlier, "252" = batch 252 and onwards
  waiver: "none",
  mode: "running", // "running" = courses marked Running in the Graduation Tracker, "manual" = picked by hand
  picked: [], // course codes picked in manual mode
  cstat: {}, // per-course status: { "CSE 1111": "retake" | "repeat" }, empty means regular
  cdrop: {}, // dropped courses: { "CSE 1111": "2026-12-05" } = date the course was dropped
  resultCr: "",
  extraFee: "",
  regDate: "", // one date for all courses
  cregs: {}, // per-course override: { "CSE 1111": "2026-12-05" }
  paid: ["", "", ""],
  paidAmt: ["", "", ""], // custom paid amount per installment
  regPaid: "", // custom paid amount at registration (batch 252)
  hidden: [], // running courses removed from this calculator
  saved: {}, // inputs of the other programs: { bsce: {...} }
};

// inputs that belong to one program; trimester and batch are shared
const PROGRAM_KEYS = [
  "waiver", "mode", "picked", "cstat", "cdrop", "resultCr", "extraFee",
  "regDate", "cregs", "paid", "paidAmt", "regPaid", "hidden",
];

const tk = (x) => "৳" + Math.round(Number(x) || 0).toLocaleString("en-IN");

// dropdown options for the themed select
const PROGRAM_OPTIONS = PROGRAMS.map((p) => ({ value: p.id, label: p.name }));
const TERM_OPTIONS = TERMS.map((t) => ({ value: t.id, label: t.label }));

const WAIVER_GROUP = {
  hsc50: "Admission",
  hsc25: "Admission",
  top100: "Result based",
  top50: "Result based",
  top25: "Result based",
  prog100: "Programmer",
  prog75: "Programmer",
  prog50: "Programmer",
  diploma: "Special waivers",
  region: "Special waivers",
  ff: "Special waivers",
  ethnic: "Special waivers",
  disMod: "Special waivers",
  disSev: "Special waivers",
  sibling: "Special waivers",
  alumniSib: "Special waivers",
  empFam: "Special waivers",
};
const WAIVER_OPTIONS = WAIVERS.map((w) => ({
  value: w.id,
  // title without the percent and the bracket text, the percent goes into a badge
  label: w.label.replace(/\s*\(.*\)$/, "").replace(/\s+\d+%/, ""),
  sub: (w.label.match(/\((.*)\)/) || [])[1] || "",
  badge: w.pct ? w.pct + "%" : "",
  group: WAIVER_GROUP[w.id] || "",
}));

// grades saved by the Graduation Tracker, read once when the modal opens
function readGrades() {
  try {
    const rec = JSON.parse(localStorage.getItem("cp-grad") || "{}");
    return rec && typeof rec === "object" && !Array.isArray(rec) ? rec : {};
  } catch {
    return {};
  }
}

// small number input that keeps the raw string so the field can be empty
function Num({ label, value, onChange, hint, step = "0.5" }) {
  return (
    <label className="field">
      <span>{label}</span>
      <input
        type="number"
        inputMode="decimal"
        min="0"
        step={step}
        value={value}
        placeholder="0"
        onChange={(e) => onChange(e.target.value)}
      />
      {hint && <small className="fc-hint">{hint}</small>}
    </label>
  );
}

const STATUS_TEXT = {
  ontime: "Paid on time",
  late: "Paid late",
  overdue: "Date passed",
  upcoming: "Upcoming",
};

// project / thesis / internship / industrial attachment courses get no waiver and no retake toggle
const isProject = (c) => /final year design project|thesis|internship|industrial attachment/i.test(c.title);
// how a course dropped on `date` is treated
function dropInfo(term, date) {
  if (date > term.withdrawal) return { state: "closed", pct: 0 };
  const d = dropStatus(term, date);
  return { state: d.pct === 100 ? "full" : d.pct === 50 ? "half" : "none", pct: d.pct };
}
const DROP_TEXT = { full: "100% refund", half: "50% refund", none: "No refund", closed: "Drop period over" };

export default function FeeCalculator({ toast, onClose }) {
  useEscape(onClose);
  useEffect(() => {
    const el = document.documentElement;
    el.classList.add("gt-open");
    return () => el.classList.remove("gt-open");
  }, []);

  const [raw, setRaw] = useLocalStorage("cp-fee", {});
  // merge saved data with defaults so old saves never break new fields
  const s = useMemo(() => {
    const r = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    const program = PROGRAMS.some((p) => p.id === r.program) ? r.program : DEFAULTS.program;
    const progCourses = getProgramCourseMap(program);
    const paid = Array.isArray(r.paid) ? [0, 1, 2].map((i) => (typeof r.paid[i] === "string" ? r.paid[i] : "")) : DEFAULTS.paid;
    const paidAmt = Array.isArray(r.paidAmt) ? [0, 1, 2].map((i) => (typeof r.paidAmt[i] === "string" ? r.paidAmt[i] : "")) : DEFAULTS.paidAmt;
    const regPaid = typeof r.regPaid === "string" ? r.regPaid : "";
    const cstat = r.cstat && typeof r.cstat === "object" && !Array.isArray(r.cstat) ? r.cstat : {};
    const picked = Array.isArray(r.picked) ? r.picked.filter((x) => typeof x === "string" && progCourses[x]) : [];
    const mode = r.mode === "manual" ? "manual" : "running";
    const cdrop = r.cdrop && typeof r.cdrop === "object" && !Array.isArray(r.cdrop) ? r.cdrop : {};
    const cregs = r.cregs && typeof r.cregs === "object" && !Array.isArray(r.cregs) ? r.cregs : {};
    const hidden = Array.isArray(r.hidden) ? r.hidden.filter((x) => typeof x === "string") : [];
    const saved = r.saved && typeof r.saved === "object" && !Array.isArray(r.saved) ? r.saved : {};
    return { ...DEFAULTS, ...r, program, paid, paidAmt, regPaid, cstat, cdrop, cregs, picked, mode, hidden, saved };
  }, [raw]);
  const set = (patch) => setRaw({ ...s, ...patch });

  const progMap = useMemo(() => getProgramCourseMap(s.program), [s.program]);

  const changeProgram = (program) => {
    if (program === s.program) return;
    // keep this program's inputs, then load the other one (empty if never used)
    const current = Object.fromEntries(PROGRAM_KEYS.map((k) => [k, s[k]]));
    const { [program]: next, ...others } = s.saved;
    set({
      ...DEFAULTS,
      mode: program === "bscse" ? "running" : "manual",
      ...next,
      term: s.term,
      batch: s.batch,
      program,
      saved: { ...others, [s.program]: current },
    });
  };

  const term = TERMS.find((t) => t.id === s.term) || TERMS[TERMS.length - 1];
  const today = todayISO();

  const [rec] = useState(readGrades);
  const [pickerOpen, setPickerOpen] = useState(false);

  // running courses come from the Graduation Tracker (BSCSE only)
  const running = useMemo(
    () =>
      s.program === "bscse"
        ? Object.keys(rec)
            .filter((code) => rec[code] === RUNNING && BY[code] && !s.hidden.includes(code))
            .map((code) => BY[code])
            .sort((a, b) => a.code.localeCompare(b.code))
        : [],
    [rec, s.program, s.hidden]
  );
  // manually picked courses for the selected program
  const manual = useMemo(() => s.picked.map((code) => progMap[code]).filter(Boolean), [s.picked, progMap]);
  const list = s.mode === "manual" ? manual : running;
  const hasCourses = list.length > 0;

  // split the chosen credits into the four fee groups
  const credits = useMemo(() => {
    const g = { normalCr: 0, retakeCr: 0, repeatCr: 0, projectCr: 0, dropped: [] };
    for (const c of list) {
      const cr = Number(c.credit) || 0;
      let type = "normal";
      if (isProject(c)) type = "project";
      else if (s.cstat[c.code] === "retake") type = "retake";
      else if (s.cstat[c.code] === "repeat") type = "repeat";
      g[type + "Cr"] += cr;
      const dropDate = s.cdrop[c.code];
      if (dropDate) g.dropped.push({ cr, type, pct: dropStatus(term, dropDate).pct });
    }
    return g;
  }, [list, s.cstat, s.cdrop, term]);

  const setCourse = (code, v) => {
    playTick("select");
    const next = { ...s.cstat };
    if (v === "regular") delete next[code];
    else next[code] = v;
    set({ cstat: next });
  };

  // picker result: a course that already has a grade is most likely a retake (BSCSE)
  const applyPicked = (codes) => {
    const cstat = { ...s.cstat };
    if (s.program === "bscse") {
      for (const code of codes) {
        if (!s.picked.includes(code) && rec[code] && rec[code] !== RUNNING && !cstat[code]) cstat[code] = "retake";
      }
    }
    set({ picked: codes, cstat });
    setPickerOpen(false);
    playTick("add");
  };
  const removePicked = (code) => {
    playTick("deselect");
    const cstat = { ...s.cstat };
    delete cstat[code];
    const cdrop = { ...s.cdrop };
    delete cdrop[code];
    const cregs = { ...s.cregs };
    delete cregs[code];
    set({ picked: s.picked.filter((x) => x !== code), cstat, cdrop, cregs });
  };

  // drop / undo drop of a course, the date defaults to today
  const toggleDrop = (code) => {
    playTick("select");
    const next = { ...s.cdrop };
    if (next[code]) delete next[code];
    else next[code] = today;
    set({ cdrop: next });
  };
  const setDropDate = (code, v) => {
    const next = { ...s.cdrop };
    if (v) next[code] = v;
    else delete next[code];
    set({ cdrop: next });
  };
  // set or clear the "paid on" date of one installment
  const setPaid = (idx, value) => {
    const p = [...s.paid];
    p[idx] = value;
    const pa = [...s.paidAmt];
    if (!value) pa[idx] = "";
    set({ paid: p, paidAmt: pa });
  };
  const setPaidAmt = (idx, value) => {
    const pa = [...s.paidAmt];
    pa[idx] = value;
    set({ paidAmt: pa });
  };
  const clearInstallment = (idx) => {
    const p = [...s.paid];
    const pa = [...s.paidAmt];
    p[idx] = "";
    pa[idx] = "";
    set({ paid: p, paidAmt: pa });
  };

  // remove a running course from this calculator only (the Graduation Tracker is not changed)
  const hideRunning = (code) => {
    playTick("deselect");
    const cstat = { ...s.cstat };
    delete cstat[code];
    const cdrop = { ...s.cdrop };
    delete cdrop[code];
    const cregs = { ...s.cregs };
    delete cregs[code];
    set({ hidden: [...s.hidden, code], cstat, cdrop, cregs });
  };
  const restoreRunning = () => set({ hidden: [] });
  const hiddenCount = s.program === "bscse" ? s.hidden.filter((code) => rec[code] === RUNNING && BY[code]).length : 0;

  // registration date of one course: its own date if set, otherwise the common date
  const regOf = (code) => (s.cregs[code] !== undefined ? s.cregs[code] : s.regDate);
  // common date: applies to every course and removes the per-course overrides
  const setAllReg = (v) => set({ regDate: v, cregs: {} });
  const setCourseReg = (code, v) => set({ cregs: { ...s.cregs, [code]: v } });

  const regDates = list.map((c) => regOf(c.code)).filter(Boolean);
  const latestReg = regDates.length ? regDates.reduce((a, b) => (a > b ? a : b)) : "";
  const adv = advisingStatus(term, latestReg);

  const res = useMemo(() => calcFee({ ...s, ...credits, programId: s.program, waiverId: s.waiver }), [s, credits]);
  const plan = useMemo(
    () =>
      buildInstallments(res.net, s.batch, term.installments, {
        paid: s.paid,
        paidAmt: s.paidAmt,
        regPaid: s.regPaid,
        advisingFine: adv.fine,
        today,
      }),
    [res.net, s.batch, term.installments, s.paid, s.paidAmt, s.regPaid, adv.fine, today]
  );
  const { rows, totalFine, payable, totalPaid, remaining } = plan;

  // quick comparison of waiver levels for the same credits
  const compare = useMemo(
    () =>
      [
        ["No waiver", "none"],
        ["25% waiver", "hsc25"],
        ["50% waiver", "hsc50"],
        ["100% waiver", "prog100"],
      ].map(([label, id]) => ({ label, net: calcFee({ ...s, ...credits, programId: s.program, waiverId: id, resultCr: "" }).net })),
    [s, credits]
  );

  const wv = res.wv;

  async function copy() {
    const text = summaryText(res, plan, term.label);
    try {
      await navigator.clipboard.writeText(text);
      playTick("add");
      toast && toast("Summary copied");
    } catch {
      toast && toast("Could not copy");
    }
  }

  const [confirmReset, setConfirmReset] = useState(false);
  useEffect(() => {
    if (!confirmReset) return;
    const t = setTimeout(() => setConfirmReset(false), 3500);
    return () => clearTimeout(t);
  }, [confirmReset]);

  function reset() {
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    setConfirmReset(false);
    playTick("deselect");
    setRaw({});
    toast && toast("Calculator reset");
  }

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal wide" role="dialog" aria-modal="true" aria-label="Fee calculator">
        <div className="m-head">
          <h3>Fee Calculator</h3>
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>

        <div className="m-body">
          {/* ---------- summary ---------- */}
          {hasCourses && (
            <section className="stats fc-stats" aria-label="Fee summary">
              <div className="stat card">
                <span className="stat-l">Gross</span>
                <span className="stat-v">{tk(res.gross)}</span>
              </div>
              <div className="stat card good">
                <span className="stat-l">Waiver</span>
                <span className="stat-v">{tk(res.waiverAmount + res.trimFeeWaiver)}</span>
              </div>
              <div className="stat card fc-net">
                <span className="stat-l">Net payable</span>
                <span className="stat-v" style={{ color: "var(--accent)" }}>
                  {tk(payable)}
                </span>
              </div>
            </section>
          )}

          {/* ---------- inputs ---------- */}
          <div className="row2">
            <div className="field">
              <span>Program</span>
              <FeeSelect ariaLabel="Program" value={s.program} options={PROGRAM_OPTIONS} onChange={changeProgram} />
            </div>
            <div className="field">
              <span>Trimester</span>
              <FeeSelect ariaLabel="Trimester" value={term.id} options={TERM_OPTIONS} onChange={(v) => set({ term: v })} />
            </div>
          </div>

          <div className="field">
            <span>Batch rule</span>
            <div className="chips">
              <button className={"chip" + (s.batch === "old" ? " on" : "")} onClick={() => set({ batch: "old" })}>
                Batch 251 & earlier
              </button>
              <button className={"chip" + (s.batch === "252" ? " on" : "")} onClick={() => set({ batch: "252" })}>
                Batch 252 & onwards
              </button>
            </div>
            <small className="fc-hint">
              {s.batch === "252" ? "৳20,000 at registration, then 40 / 30 / 30 of the rest." : "40 / 30 / 30 of the full amount."}
            </small>
          </div>

          <h4>Courses</h4>
          <div className="fc-mode" style={{ "--i": s.mode === "manual" ? 1 : 0 }} role="tablist" aria-label="Course source">
            <button role="tab" aria-selected={s.mode === "running"} onClick={() => set({ mode: "running" })}>
              <Icon name="cap" size={15} /> Running courses <small>{running.length}</small>
            </button>
            <button role="tab" aria-selected={s.mode === "manual"} onClick={() => set({ mode: "manual" })}>
              <Icon name="plus" size={15} /> Choose manually <small>{s.picked.length}</small>
            </button>
          </div>

          {s.mode === "running" && hiddenCount > 0 && (
            <button type="button" className="fc-restore" onClick={restoreRunning}>
              <Icon name="sync" size={13} /> Restore removed courses ({hiddenCount})
            </button>
          )}

          {!hasCourses && s.mode === "running" && (
            <div className="fc-empty">
              <b>No running courses</b>
              <span>
                {hiddenCount > 0
                  ? "You removed them here. Use the restore button to bring them back."
                  : s.program === "bscse"
                  ? "Mark courses as Running in the Graduation Tracker."
                  : "Graduation Tracker supports BSCSE only. Switch to Choose manually."}
              </span>
            </div>
          )}

          {/* only the plus button opens the picker, the box itself is not clickable */}
          {!hasCourses && s.mode === "manual" && (
            <div className="fc-addbox">
              <button type="button" className="fc-plus" aria-label="Add courses" onClick={() => setPickerOpen(true)}>
                <Icon name="plus" size={18} />
              </button>
              <div className="fc-addbox-text">
                <b>Add courses</b>
                <small>Tap + to search the course list</small>
              </div>
            </div>
          )}

          {hasCourses && (
            <div className="fc-courses">
              <div className="fc-sum">
                <span>
                  <b>{list.length}</b> courses · <b>{res.totalCr}</b> credits
                </span>
                {s.mode === "manual" && (
                  <button className="btn ghost sm" onClick={() => setPickerOpen(true)}>
                    <Icon name="plus" size={13} /> Add
                  </button>
                )}
              </div>
              <div className="fc-regall">
                <div className="fc-paid-wrap">
                  <label className="fc-paid">
                    <span>Registration on (all courses)</span>
                    <input type="date" value={s.regDate} onChange={(e) => setAllReg(e.target.value)} />
                  </label>
                  {s.regDate && (
                    <button type="button" className="fc-undo" onClick={() => setAllReg("")}>
                      Clear
                    </button>
                  )}
                </div>
                {adv.state === "ok" && <small className="fc-hint">In time, no fine.</small>}
                {adv.state === "late" && <small className="fc-bad">Late advising, fine {tk(adv.fine)} (allowed until {fmtDate(term.lateAdvisingEnd)}).</small>}
                {adv.state === "closed" && <small className="fc-bad">Advising is closed for this trimester.</small>}
              </div>
              {list.map((c) => {
                const proj = isProject(c);
                const st = s.cstat[c.code] || "regular";
                const dd = s.cdrop[c.code] || "";
                const di = dd ? dropInfo(term, dd) : null;
                return (
                  <div className={"card fc-course" + (dd ? " dropped" : "")} key={c.code}>
                    <div className="fc-course-main">
                      <b>{c.code}</b>
                      <em>{c.credit} cr</em>
                      <span className="fc-sub">{c.title}</span>
                    </div>
                    <div className="fc-course-right">
                      {proj ? (
                        <span className="fc-chip">Project / internship, no waiver</span>
                      ) : (
                        <div className="chips fc-course-chips">
                          {[
                            ["regular", "Regular"],
                            ["retake", "Retake"],
                            ["repeat", "Repeat"],
                          ].map(([id, label]) => (
                            <button key={id} className={"chip" + (st === id ? " on" : "")} onClick={() => setCourse(c.code, id)} aria-pressed={st === id}>
                              {label}
                            </button>
                          ))}
                        </div>
                      )}
                      <button type="button" className={"chip fc-dropchip" + (dd ? " on" : "")} aria-pressed={!!dd} onClick={() => toggleDrop(c.code)}>
                        Drop
                      </button>
                      <button
                        type="button"
                        className="fc-x"
                        aria-label={`Remove ${c.code}`}
                        onClick={() => (s.mode === "manual" ? removePicked(c.code) : hideRunning(c.code))}
                      >
                        <Icon name="close" size={14} />
                      </button>
                    </div>
                    <div className="fc-dropbar">
                      <div className="fc-paid-wrap">
                        <label className="fc-paid">
                          <span>Registration on</span>
                          <input type="date" value={regOf(c.code)} onChange={(e) => setCourseReg(c.code, e.target.value)} />
                        </label>
                      </div>
                    </div>
                    {dd && (
                      <div className="fc-dropbar">
                        <label className="fc-paid">
                          <span>Dropped on</span>
                          <input type="date" value={dd} onChange={(e) => setDropDate(c.code, e.target.value)} />
                        </label>
                        <span className={"fc-chip drop-" + di.state}>
                          {DROP_TEXT[di.state]}
                          {di.pct > 0 && " · adjustable"}
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
              <small className="fc-hint">Retake: 50% off · Repeat: full price · no waiver on either.</small>
            </div>
          )}

          <h4>Scholarship / waiver</h4>
          <div className="field">
            <FeeSelect ariaLabel="Scholarship or waiver" value={s.waiver} options={WAIVER_OPTIONS} onChange={(v) => set({ waiver: v })} />
            <small className="fc-hint">Only one waiver applies.</small>
          </div>

          {wv.capByResult && (
            <Num
              label="Credits of the result trimester (optional)"
              value={s.resultCr}
              onChange={(v) => set({ resultCr: v })}
              hint="Waiver covers only these credits."
            />
          )}

          <Num
            label="Transport / gym fee / others (in total)"
            value={s.extraFee}
            onChange={(v) => set({ extraFee: v })}
            step="1"
          />

          {res.belowMin && (
            <div className="notice">Under {RULES.minCredits} credits, so the waiver is not applied.</div>
          )}
          {res.capped && (
            <div className="notice">Waiver limited to {s.resultCr} credits (result-trimester cap).</div>
          )}
          {wv.pct > 0 && !res.belowMin && (
            <small className="fc-hint">To keep it: at least {RULES.minCredits} credits and GPA {RULES.minGpaScholarship}+.</small>
          )}

          {hasCourses && (
            <>
              {/* ---------- breakdown ---------- */}
              <h4>Breakdown</h4>
              <div className="card fc-box">
                <div className="fc-line">
                  <span>Regular tuition ({credits.normalCr} cr × {tk(res.rate)})</span>
                  <b>{tk(res.normalTuition)}</b>
                </div>
                {res.retakeTuition > 0 && (
                  <div className="fc-line">
                    <span>Retake (50% off)</span>
                    <b>{tk(res.retakeTuition)}</b>
                  </div>
                )}
                {res.repeatTuition > 0 && (
                  <div className="fc-line">
                    <span>Retake / repeat (full)</span>
                    <b>{tk(res.repeatTuition)}</b>
                  </div>
                )}
                {res.projectTuition > 0 && (
                  <div className="fc-line">
                    <span>Project / thesis / internship</span>
                    <b>{tk(res.projectTuition)}</b>
                  </div>
                )}
                <div className="fc-line">
                  <span>Trimester fee{res.prog.labFee ? " + lab fee" : ""}</span>
                  <b>{tk(res.trimFee)}</b>
                </div>
                {res.extraFee > 0 && (
                  <div className="fc-line">
                    <span>Transport / gym / others</span>
                    <b>{tk(res.extraFee)}</b>
                  </div>
                )}
                {res.refund > 0 && (
                  <div className="fc-line fc-ok">
                    <span>Drop refund (adjustable)</span>
                    <b>− {tk(res.refund)}</b>
                  </div>
                )}
                {res.waiverAmount + res.trimFeeWaiver > 0 && (
                  <div className="fc-line fc-ok">
                    <span>Waiver</span>
                    <b>− {tk(res.waiverAmount + res.trimFeeWaiver)}</b>
                  </div>
                )}
                {totalFine > 0 && (
                  <div className="fc-line fc-bad">
                    <span>Late fine</span>
                    <b>+ {tk(totalFine)}</b>
                  </div>
                )}
                <div className="fc-line fc-total">
                  <span>Net payable</span>
                  <b>{tk(payable)}</b>
                </div>
              </div>

              {/* ---------- installments + fines ---------- */}
              <h4>Installments and late fine</h4>

              <div className="fc-inst">
                {rows.map((r) => {
                  const st = r.status;
                  const isReg = r.key === "reg";
                  const hasInput = isReg ? s.regPaid !== "" : Boolean(s.paid[r.idx] || s.paidAmt[r.idx] !== "");
                  return (
                    <div className="card fc-row" key={r.key}>
                      <div className="fc-row-top">
                        <div>
                          <b>{r.label}</b>
                          {r.pct ? <em> {r.pct}%</em> : null}
                          <div className="fc-sub">{r.due ? `Due ${fmtDate(r.due)}` : "At registration"}</div>
                        </div>
                        <span className="fc-amt">{tk(r.amount)}</span>
                      </div>

                      {isReg ? (
                        <div className="fc-row-bot">
                          <div className="fc-paid-wrap">
                            <label className="fc-paid">
                              <span>Paid (৳)</span>
                              <input
                                type="number"
                                inputMode="numeric"
                                min="0"
                                step="1"
                                placeholder={String(r.amount)}
                                value={s.regPaid}
                                onChange={(e) => set({ regPaid: e.target.value })}
                              />
                            </label>
                            {hasInput && (
                              <button type="button" className="fc-undo" onClick={() => set({ regPaid: "" })}>
                                Clear
                              </button>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div className="fc-row-bot">
                          <div className="fc-paid-wrap">
                            <label className="fc-paid">
                              <span>Paid on</span>
                              <input type="date" value={s.paid[r.idx]} onChange={(e) => setPaid(r.idx, e.target.value)} />
                            </label>
                            <label className="fc-paid">
                              <span>Paid (৳)</span>
                              <input
                                type="number"
                                inputMode="numeric"
                                min="0"
                                step="1"
                                placeholder={s.paid[r.idx] ? String(r.amount) : "0"}
                                value={s.paidAmt[r.idx]}
                                onChange={(e) => setPaidAmt(r.idx, e.target.value)}
                              />
                            </label>
                            {hasInput && (
                              <button type="button" className="fc-undo" onClick={() => clearInstallment(r.idx)}>
                                Clear
                              </button>
                            )}
                          </div>
                          {st && !(r.isPaid && !s.paid[r.idx]) && (
                            <span className={"fc-chip " + st.state}>
                              {STATUS_TEXT[st.state]}
                              {st.state === "upcoming" && ` · ${st.days} day${st.days === 1 ? "" : "s"} left`}
                              {st.state === "late" && ` · +${tk(st.fine)}`}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className={"card fc-box" + (totalFine > 0 ? " fc-warn" : "")}>
                <div className="fc-line">
                  <span>Total fine so far</span>
                  <b>{tk(totalFine)}</b>
                </div>
                {totalPaid > 0 && (
                  <div className="fc-line fc-ok">
                    <span>Total paid so far</span>
                    <b>− {tk(totalPaid)}</b>
                  </div>
                )}
                <div className="fc-line fc-total">
                  <span>Remaining due</span>
                  <b>{tk(remaining)}</b>
                </div>
              </div>
            </>
          )}

          {/* ---------- extras ---------- */}
          {hasCourses && (
            <>
              <h4>Same credits, different waiver</h4>
              <div className="card fc-box">
                {compare.map((c) => (
                  <div className="fc-line" key={c.label}>
                    <span>{c.label}</span>
                    <b>{tk(c.net)}</b>
                  </div>
                ))}
              </div>
            </>
          )}

          <h4>Whole degree ({res.prog.name}, {res.prog.credits} credits)</h4>
          <div className="card fc-box">
            <div className="fc-line">
              <span>Without waiver</span>
              <b>{tk(res.prog.degree.none)}</b>
            </div>
            <div className="fc-line">
              <span>25% waiver</span>
              <b>{tk(res.prog.degree.w25)}</b>
            </div>
            <div className="fc-line">
              <span>50% waiver</span>
              <b>{tk(res.prog.degree.w50)}</b>
            </div>
            <small className="fc-hint">Includes admission and all trimester fees.</small>
          </div>

          <p className="fc-foot">Estimate only. Confirm with the UIU accounts office.</p>
        </div>

        <div className="m-foot">
          <button type="button" className={"fc-reset" + (confirmReset ? " armed" : "")} onClick={reset}>
            <Icon name="trash" size={14} />
            {confirmReset ? "Tap again to erase all" : "Reset all"}
          </button>
          <button className="btn primary" onClick={copy}>
            <Icon name="link" size={14} /> Copy summary
          </button>
        </div>
      </div>

      {pickerOpen && (
        <CoursePicker
          program={s.program}
          selected={s.picked}
          rec={rec}
          onApply={applyPicked}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </div>
  );
}