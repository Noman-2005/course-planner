import { memo, useCallback, useDeferredValue, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import Icon from "./Icon.jsx";
import { useEscape } from "./utils.js";
import { RUNNING } from "./graduation.js";
import { getProgramCourses } from "./programCourses.js";
import "./CoursePicker.css";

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

export default function CoursePicker({ program = "bscse", selected = [], rec = {}, onApply, onClose }) {
  useEscape(onClose);
  const courses = useMemo(() => getProgramCourses(program), [program]);
  const courseMap = useMemo(() => Object.fromEntries(courses.map((c) => [c.code, c])), [courses]);

  const [draft, setDraft] = useState(() => new Set(selected.filter((code) => courseMap[code])));
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("all");
  const dq = useDeferredValue(q);

  const availableFilters = useMemo(() => {
    const types = new Set(courses.map((c) => c.type));
    return FILTERS.filter(([id]) => id === "all" || types.has(id));
  }, [courses]);

  const groups = useMemo(() => {
    const needle = dq.trim().toLowerCase();
    const list = courses.filter(
      (c) => (filter === "all" || c.type === filter) && (!needle || (c.code + " " + c.title).toLowerCase().includes(needle))
    );
    const out = [];
    const push = (title, items) => items.length && out.push({ title, items });
    const core = list.filter((c) => c.type === "core");
    const triSet = [...new Set(core.map((c) => c.tri))].sort((a, b) => a - b);
    for (const t of triSet) {
      const items = core.filter((c) => c.tri === t);
      const title = items[0]?.groupLabel || `Trimester ${t}`;
      push(title, items);
    }
    push(GROUP_TITLE.ged, list.filter((c) => c.type === "ged"));
    push(GROUP_TITLE.elective, list.filter((c) => c.type === "elective"));
    return out;
  }, [courses, dq, filter]);

  const picked = [...draft];
  const totalCr = picked.reduce((a, code) => a + (courseMap[code]?.credit || 0), 0);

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
          {availableFilters.length > 2 && (
            <div className="chips cpk-filters">
              {availableFilters.map(([id, label]) => (
                <button key={id} className={"chip" + (filter === id ? " on" : "")} onClick={() => setFilter(id)}>
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="cpk-list">
          {courses.length === 0 ? (
            <div className="cpk-empty">Course list for this program has not been added yet.</div>
          ) : groups.length === 0 ? (
            <div className="cpk-empty">No course matches your search.</div>
          ) : (
            groups.map((g) => (
              <div key={g.title}>
                <div className="cpk-group">{g.title}</div>
                {g.items.map((c) => (
                  <Row key={c.code} c={c} sel={draft.has(c.code)} grade={program === "bscse" ? rec[c.code] : undefined} onToggle={toggle} />
                ))}
              </div>
            ))
          )}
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