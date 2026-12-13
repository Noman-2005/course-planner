import { useEffect, useMemo, useState } from "react";
import Icon from "./Icon.jsx";
import { useEscape, useLocalStorage } from "./utils.js";
import { playTick } from "./sound.js";
import { BY, RUNNING } from "./graduation.js";
import { RULES, PROGRAMS, WAIVERS, TERMS } from "./feeData.js";
import {
  calcFee,
  buildInstallments,
  installmentStatus,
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
  resultCr: "",
  extraFee: "",
  regDate: "",
  paid: ["", "", ""],
};

const tk = (x) => "Tk " + Math.round(Number(x) || 0).toLocaleString("en-IN");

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
  overdue: "Overdue",
  upcoming: "Upcoming",
};

// project / thesis / internship courses get no waiver and no retake toggle
const isProject = (c) => /final year design project|thesis|internship/i.test(c.title);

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
    const paid = Array.isArray(r.paid) ? [0, 1, 2].map((i) => (typeof r.paid[i] === "string" ? r.paid[i] : "")) : DEFAULTS.paid;
    const cstat = r.cstat && typeof r.cstat === "object" && !Array.isArray(r.cstat) ? r.cstat : {};
    const picked = Array.isArray(r.picked) ? r.picked.filter((x) => typeof x === "string" && BY[x]) : [];
    const mode = r.mode === "manual" ? "manual" : "running";
    return { ...DEFAULTS, ...r, paid, cstat, picked, mode };
  }, [raw]);
  const set = (patch) => setRaw({ ...s, ...patch });

  const term = TERMS.find((t) => t.id === s.term) || TERMS[TERMS.length - 1];
  const today = todayISO();

  const [rec] = useState(readGrades);
  const [pickerOpen, setPickerOpen] = useState(false);

  // running courses come from the Graduation Tracker
  const running = useMemo(
    () =>
      Object.keys(rec)
        .filter((code) => rec[code] === RUNNING && BY[code])
        .map((code) => BY[code])
        .sort((a, b) => a.code.localeCompare(b.code)),
    [rec]
  );
  // manually picked courses
  const manual = useMemo(() => s.picked.map((code) => BY[code]).filter(Boolean), [s.picked]);
  const list = s.mode === "manual" ? manual : running;
  const hasCourses = list.length > 0;

  // split the chosen credits into the four fee groups
  const credits = useMemo(() => {
    const g = { normalCr: 0, retakeCr: 0, repeatCr: 0, projectCr: 0 };
    for (const c of list) {
      const cr = Number(c.credit) || 0;
      if (isProject(c)) g.projectCr += cr;
      else if (s.cstat[c.code] === "retake") g.retakeCr += cr;
      else if (s.cstat[c.code] === "repeat") g.repeatCr += cr;
      else g.normalCr += cr;
    }
    return g;
  }, [list, s.cstat]);

  const setCourse = (code, v) => {
    playTick("select");
    const next = { ...s.cstat };
    if (v === "regular") delete next[code];
    else next[code] = v;
    set({ cstat: next });
  };

  // picker result: a course that already has a grade is most likely a retake
  const applyPicked = (codes) => {
    const cstat = { ...s.cstat };
    for (const code of codes) {
      if (!s.picked.includes(code) && rec[code] && rec[code] !== RUNNING && !cstat[code]) cstat[code] = "retake";
    }
    set({ picked: codes, cstat });
    setPickerOpen(false);
    playTick("add");
  };
  const removePicked = (code) => {
    playTick("deselect");
    const cstat = { ...s.cstat };
    delete cstat[code];
    set({ picked: s.picked.filter((x) => x !== code), cstat });
  };

  const res = useMemo(() => calcFee({ ...s, ...credits, programId: s.program, waiverId: s.waiver }), [s, credits]);
  const rows = useMemo(() => buildInstallments(res.net, s.batch, term.installments), [res.net, s.batch, term]);

  // fines
  const instRows = rows.filter((r) => r.key !== "reg");
  const stats = instRows.map((r) => installmentStatus(r.due, s.paid[r.idx], today));
  const adv = advisingStatus(term, s.regDate);
  const totalFine = stats.reduce((a, x) => a + x.fine, 0) + adv.fine;
  const drop = dropStatus(term, today);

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
    const text = summaryText(res, rows, term.label);
    try {
      await navigator.clipboard.writeText(text);
      playTick("add");
      toast && toast("Summary copied");
    } catch {
      toast && toast("Could not copy");
    }
  }

  function reset() {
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
          <section className="stats" aria-label="Fee summary">
            <div className="stat card">
              <span className="stat-l">Gross</span>
              <span className="stat-v">{tk(res.gross)}</span>
            </div>
            <div className="stat card good">
              <span className="stat-l">Waiver</span>
              <span className="stat-v">{tk(res.waiverAmount + res.trimFeeWaiver)}</span>
            </div>
            <div className="stat card">
              <span className="stat-l">Net payable</span>
              <span className="stat-v" style={{ color: "var(--accent)" }}>
                {tk(res.net)}
              </span>
            </div>
          </section>
          )}

          {/* ---------- inputs ---------- */}
          <div className="row2">
            <div className="field">
              <span>Program</span>
              <FeeSelect ariaLabel="Program" value={s.program} options={PROGRAM_OPTIONS} onChange={(v) => set({ program: v })} />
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
                Batch 251 &amp; earlier
              </button>
              <button className={"chip" + (s.batch === "252" ? " on" : "")} onClick={() => set({ batch: "252" })}>
                Batch 252 &amp; onwards
              </button>
            </div>
            {s.batch === "252" ? (
              <small className="fc-hint">Tk 20,000 at registration, then 40% / 30% / 30% of the rest.</small>
            ) : (
              <small className="fc-hint">40% / 30% / 30% of the full amount. Confirm the first-installment rule with UIU.</small>
            )}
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

          {s.mode === "running" ? (
            <div className="notice fc-soft">
              Uses the courses you marked as Running in the Graduation Tracker. Open the Graduation Tracker first and mark every
              course you are taking this trimester, or switch to Choose manually.
            </div>
          ) : (
            <div className="notice fc-soft">Pick any courses from your degree list. Courses you already have a grade for are marked as Retake, change it if that is wrong.</div>
          )}

          {!hasCourses && s.mode === "running" && (
            <div className="empty">
              <b>No running courses found</b>
              <span className="fc-hint">Mark your current courses as Running in the Graduation Tracker and open this calculator again, or choose the courses manually.</span>
              <button className="btn primary sm" onClick={() => set({ mode: "manual" })}>
                <Icon name="plus" size={13} /> Choose manually
              </button>
            </div>
          )}

          {!hasCourses && s.mode === "manual" && (
            <button className="fc-add" onClick={() => setPickerOpen(true)}>
              <span className="fc-add-ico">
                <Icon name="plus" size={22} />
              </span>
              <b>Add courses</b>
              <span className="fc-hint">Search and select from the full course list</span>
            </button>
          )}

          {hasCourses && (
            <div className="fc-courses">
              <div className="fc-sum">
                <span>
                  <b>{list.length}</b> courses · <b>{res.totalCr}</b> credits
                </span>
                {s.mode === "manual" && (
                  <button className="btn ghost sm" onClick={() => setPickerOpen(true)}>
                    <Icon name="plus" size={13} /> Add / edit courses
                  </button>
                )}
              </div>
              {list.map((c) => {
                const proj = isProject(c);
                const st = s.cstat[c.code] || "regular";
                return (
                  <div className="card fc-course" key={c.code}>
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
                      {s.mode === "manual" && (
                        <button className="fc-x" aria-label={`Remove ${c.code}`} onClick={() => removePicked(c.code)}>
                          <Icon name="close" size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
              <small className="fc-hint">
                Retake = first time retaking a course (50% off). Repeat = second time or more (full price). Neither gets a waiver.
              </small>
            </div>
          )}

          <h4>Scholarship / waiver</h4>
          <div className="field">
            <FeeSelect ariaLabel="Scholarship or waiver" value={s.waiver} options={WAIVER_OPTIONS} onChange={(v) => set({ waiver: v })} />
            <small className="fc-hint">Only the best one applies, scholarship and waiver cannot be combined.</small>
          </div>

          {wv.capByResult && (
            <Num
              label="Credits of the result trimester (optional)"
              value={s.resultCr}
              onChange={(v) => set({ resultCr: v })}
              hint="The waiver covers only this many credits if you register for more."
            />
          )}

          <Num label="Transport / gym fee (optional)" value={s.extraFee} onChange={(v) => set({ extraFee: v })} step="1" hint="Paid in the same 40/30/30 installments." />

          {res.belowMin && (
            <div className="notice">
              You registered fewer than {RULES.minCredits} credits, so the {wv.label.split(" (")[0]} is not applied.
            </div>
          )}
          {res.capped && (
            <div className="notice">The waiver is limited to {s.resultCr} credits because of the result-trimester cap.</div>
          )}
          {wv.pct > 0 && !res.belowMin && (
            <div className="notice fc-soft">
              Keep at least {RULES.minCredits} credits every trimester and a GPA of {RULES.minGpaScholarship}+ (check your scholarship&apos;s own GPA rule). Taking an &quot;I&quot; grade or an improvement exam removes the scholarship in the next trimester.
            </div>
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
                <span>Transport / gym</span>
                <b>{tk(res.extraFee)}</b>
              </div>
            )}
            {res.waiverAmount + res.trimFeeWaiver > 0 && (
              <div className="fc-line fc-ok">
                <span>Waiver</span>
                <b>− {tk(res.waiverAmount + res.trimFeeWaiver)}</b>
              </div>
            )}
            <div className="fc-line fc-total">
              <span>Net payable</span>
              <b>{tk(res.net)}</b>
            </div>
          </div>

          {/* ---------- installments + fines ---------- */}
          <h4>Installments and late fine</h4>
          <label className="field">
            <span>Course advising / registration date (optional)</span>
            <input type="date" value={s.regDate} onChange={(e) => set({ regDate: e.target.value })} />
            {adv.state === "ok" && <small className="fc-hint">On time, no fine.</small>}
            {adv.state === "late" && <small className="fc-bad">Late advising, fine {tk(adv.fine)} (allowed until {fmtDate(term.lateAdvisingEnd)}).</small>}
            {adv.state === "closed" && <small className="fc-bad">Advising is closed for this trimester.</small>}
          </label>

          <div className="fc-inst">
            {rows.map((r) => {
              const st = r.key === "reg" ? null : stats[r.idx];
              return (
                <div className="card fc-row" key={r.key}>
                  <div className="fc-row-top">
                    <div>
                      <b>{r.label}</b>
                      {r.pct ? <em> {r.pct}%</em> : null}
                      <div className="fc-sub">
                        {r.due ? `Due ${fmtDate(r.due)}` : "Before course registration"} · total paid by then {tk(r.cumulative)}
                      </div>
                    </div>
                    <span className="fc-amt">{tk(r.amount)}</span>
                  </div>
                  {st && (
                    <div className="fc-row-bot">
                      <label className="fc-paid">
                        <span>Paid on</span>
                        <input
                          type="date"
                          value={s.paid[r.idx]}
                          onChange={(e) => {
                            const p = [...s.paid];
                            p[r.idx] = e.target.value;
                            set({ paid: p });
                          }}
                        />
                      </label>
                      <span className={"fc-chip " + st.state}>
                        {STATUS_TEXT[st.state]}
                        {st.state === "upcoming" && ` · ${st.days} day${st.days === 1 ? "" : "s"} left`}
                        {(st.state === "late" || st.state === "overdue") && ` · +${tk(st.fine)}`}
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className={"card fc-box" + (totalFine > 0 ? " fc-warn" : "")}>
            <div className="fc-line fc-total">
              <span>Total fine so far</span>
              <b>{tk(totalFine)}</b>
            </div>
            {totalFine > 0 && (
              <div className="fc-line">
                <span>Amount with fine</span>
                <b>{tk(res.net + totalFine)}</b>
              </div>
            )}
          </div>
          </>
          )}

          {/* ---------- extras ---------- */}
          <h4>If you drop a course</h4>
          <div className="notice fc-soft">
            {drop.pct === 100 && <>Dropping today gives a 100% adjustable refund (until {fmtDate(drop.until)}). </>}
            {drop.pct === 50 && <>Dropping today gives a 50% adjustable refund (until {fmtDate(drop.until)}). </>}
            {drop.pct === 0 && <>The refund deadlines have passed. </>}
            100% until {fmtDate(term.drop100)}, 50% until {fmtDate(term.drop50)}, last day of withdrawal {fmtDate(term.withdrawal)}.
          </div>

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
            <small className="fc-hint">From the UIU fee table. It includes the admission fee and every trimester fee.</small>
          </div>

          <p className="fc-foot">UIU may change fees and policies without notice. This is an estimate, confirm with the accounts office.</p>
        </div>

        <div className="m-foot">
          <button className="btn ghost" onClick={reset}>
            Reset
          </button>
          <button className="btn primary" onClick={copy}>
            <Icon name="link" size={14} /> Copy summary
          </button>
        </div>
      </div>
    </div>
  );
}