import { memo, useCallback, useDeferredValue, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import Icon from "./Icon.jsx";
import { useEscape } from "./utils.js";
import { COURSES, RUNNING } from "./graduation.js";
import "./CoursePicker.css";

/*
  Full-screen course picker for the fee calculator.
  selected: array of course codes, rec: grades saved by the Graduation Tracker,
  onApply(codes) is called with the final selection, onClose() discards changes.
*/

const FILTERS = [
  ["all", "All"],
  ["core", "Core"],
  ["ged", "GED"],
  ["elective", "Electives"],
];

const GROUP_TITLE = { ged: "General education", elective: "Electives" };

function GradeTag({ grade }) {
  if (!grade) return null;
  if (grade === RUNNING) return <span className="cpk-tag run">Running</span>;
  if (grade === "F") return <span className="cpk-tag f">F</span>;
  return <span className="cpk-tag">Done · {grade}</span>;
}

// one course row, memoized so toggling a course only re-renders that row
const Row = memo(function Row({ c, sel, grade, onToggle }) {
  return (
    <button type="button" className={"cpk-row" + (sel ? " sel" : "")} role="checkbox" aria-checked={sel} onClick={() => onToggle(c.code)}>
      <span className="cpk-check" aria-hidden="true">
        {sel && <Icon name="check" size={14} />}
      </span>
      <span className="cpk-main">
        <b>{c.code}</b>
        <span>{c.title}</span>
      </span>
      <span className="cpk-meta">
        <GradeTag grade={grade} />
        <span className="cpk-cr">{c.credit} cr</span>
      </span>
    </button>
  );
});

const COARSE = typeof window !== "undefined" && window.matchMedia && window.matchMedia("(pointer: coarse)").matches;

export default function CoursePicker({ selected = [], rec = {}, onApply, onClose }) {
  useEscape(onClose);
  const [draft, setDraft] = useState(() => new Set(selected));
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("all");
  // typing stays instant, the list catches up right after
  const dq = useDeferredValue(q);

  const groups = useMemo(() => {
    const needle = dq.trim().toLowerCase();
    const list = COURSES.filter(
      (c) => (filter === "all" || c.type === filter) && (!needle || (c.code + " " + c.title).toLowerCase().includes(needle))
    );
    const out = [];
    const push = (title, items) => items.length && out.push({ title, items });
    const core = list.filter((c) => c.type === "core");
    const triSet = [...new Set(core.map((c) => c.tri))].sort((a, b) => a - b);
    for (const t of triSet) push(`Trimester ${t}`, core.filter((c) => c.tri === t));
    push(GROUP_TITLE.ged, list.filter((c) => c.type === "ged"));
    push(GROUP_TITLE.elective, list.filter((c) => c.type === "elective"));
    return out;
  }, [dq, filter]);

  const picked = [...draft];
  const totalCr = picked.reduce((a, code) => a + (COURSES.find((c) => c.code === code)?.credit || 0), 0);

  const toggle = useCallback(
    (code) =>
      setDraft((d) => {
        const n = new Set(d);
        n.has(code) ? n.delete(code) : n.add(code);
        return n;
      }),
    []
  );

  return createPortal(
    <div className="cpk-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="cpk" role="dialog" aria-modal="true" aria-label="Choose courses">
        <div className="cpk-head">
          <div>
            <h3>Choose courses</h3>
            <p>Pick the courses you want to calculate the fee for.</p>
          </div>
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>

        <div className="cpk-tools">
          <div className="cpk-search">
            <Icon name="search" size={16} />
            <input type="search" placeholder="Search by code or title" value={q} onChange={(e) => setQ(e.target.value)} autoFocus={!COARSE} />
          </div>
          <div className="chips cpk-filters">
            {FILTERS.map(([id, label]) => (
              <button key={id} className={"chip" + (filter === id ? " on" : "")} onClick={() => setFilter(id)}>
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="cpk-list">
          {groups.length === 0 && <div className="cpk-empty">No course matches your search.</div>}
          {groups.map((g) => (
            <div key={g.title}>
              <div className="cpk-group">{g.title}</div>
              {g.items.map((c) => (
                <Row key={c.code} c={c} sel={draft.has(c.code)} grade={rec[c.code]} onToggle={toggle} />
              ))}
            </div>
          ))}
        </div>

        <div className="cpk-foot">
          <div className="cpk-count">
            <b>{picked.length}</b> selected · <b>{totalCr}</b> credits
          </div>
          <div className="cpk-actions">
            <button className="btn ghost" onClick={() => setDraft(new Set())} disabled={!picked.length}>
              Clear
            </button>
            <button className="btn primary" onClick={() => onApply(picked)}>
              Done
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}