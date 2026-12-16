import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Icon from "./Icon.jsx";
import Routine from "./Routine.jsx";
import CourseForm from "./CourseForm.jsx";
import ClassDetail from "./ClassDetail.jsx";
import PlansModal from "./PlansModal.jsx";
import IcsDialog from "./IcsDialog.jsx";
import { itemsFor } from "./plans.js";
import { encodeShare, decodeShare } from "./share.js";
import { findConflicts, overlaps, useLocalStorage, uid, fmt, fmtDur, toMin, slug, HUES } from "./utils.js";
import CampusHero from "./CampusHero.jsx";
import SyncModal from "./SyncPanel.jsx";
import { getCode, startSync } from "./syncClient.js";
import { playTick, isSoundOn, setSoundOn } from "./sound.js";
import uiuLogo from "./assets/uiu-logo.png";
import { applyTerm, TERM_LIST, termOf } from "./graduation.js";
import FeeSelect from "./FeeSelect.jsx";

const AdminModal = lazy(() => import("./AdminModal.jsx"));
// fee calculator is loaded only when the modal is opened
const FeeCalculator = lazy(() => import("./FeeCalculator.jsx"));
const loadGrad = () => import("./GraduationTracker.jsx");
const GraduationTracker = lazy(loadGrad);
if (typeof window !== "undefined") {
  (window.requestIdleCallback || ((fn) => setTimeout(fn, 2500)))(() => loadGrad());
}
const EMPTY = { program: "", term: "", courses: [] };

const AUTO_MODES = [
  { id: "default", icon: "spark", name: "Smart", hint: "Smallest gaps between your classes." },
  { id: "morning", icon: "sun", name: "Morning", hint: "Classes start from 8:30 AM." },
  { id: "evening", icon: "moon", name: "Evening", hint: "Classes only after 12:30 PM." },
];

/* ---------- Auto plan helpers ---------- */

function shuffleArr(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const MORNING_START = 8 * 60 + 30; // 8:30 AM
const NOON_CUT = 12 * 60 + 30; // 12:30 PM
// the user's explicit Morning/Evening choice counts 2x more than a gap minute (tweak if you like)
const PREF_WEIGHT = 2;

function groupByDay(chosen) {
  const byDay = {};
  for (const { s } of chosen) for (const d of s.days) (byDay[d] = byDay[d] || []).push(s);
  for (const d in byDay) byDay[d].sort((p, q) => p.a - q.a);
  return byDay;
}

// total idle time between classes (minutes)
function gapOf(chosen) {
  const byDay = groupByDay(chosen);
  let total = 0;
  for (const d in byDay) {
    const list = byDay[d];
    for (let i = 1; i < list.length; i++) total += Math.max(0, list[i].a - list[i - 1].b);
  }
  return total;
}

// how far a plan is from the chosen priority (0 = perfect)
function prefPenalty(chosen, mode) {
  if (mode === "default") return 0;
  const byDay = groupByDay(chosen);
  let p = 0;
  for (const d in byDay) {
    const list = byDay[d];
    const first = list[0].a;
    if (mode === "morning") {
      p += Math.max(0, first - MORNING_START) * 0.5; // day should start at 8:30
      for (const x of list) p += Math.max(0, x.a - NOON_CUT); // afternoon classes cost
    } else {
      p += Math.max(0, first - NOON_CUT) * 0.5; // day should start at 12:30
      for (const x of list) p += Math.max(0, NOON_CUT - x.a); // morning classes cost
    }
  }
  return p;
}

const inWindow = (s, mode) => (mode === "morning" ? s.a < NOON_CUT : s.a >= NOON_CUT);

// Builds conflict-free section combinations.
// Ranked by: (gap between classes) + (distance from morning/evening priority). Gap always counts.
function buildAutoCombos(courses, mode = "default", maxCombos = 20000, timeMs = 600) {
  const single = (s) => (mode === "default" ? 0 : prefPenalty([{ s }], mode));
  const base = courses
    .filter((c) => c.sections.length)
    .map((c) => ({
      code: c.code,
      // shuffle for variety, then (if a priority is set) try the best-fitting sections first
      secs: shuffleArr(
        c.sections.map((s) => ({ sec: s.sec, days: s.days, a: toMin(s.start), b: toMin(s.end) }))
      ).sort((p, q) => single(p) - single(q)),
    }));

  const clash = (x, y) => x.a < y.b && y.a < x.b && x.days.some((d) => y.days.includes(d));

  const results = [];
  const chosen = [];
  const t0 = performance.now();
  let tick = 0;
  let timedOut = false;

  const bt = (remaining) => {
    if (timedOut || results.length >= maxCombos) return;
    if ((++tick & 255) === 0 && performance.now() - t0 > timeMs) {
      timedOut = true;
      return;
    }
    if (!remaining.length) {
      const picks = {};
      for (const { code, s } of chosen) picks[code] = s.sec;
      const gap = gapOf(chosen);
      results.push({
        picks,
        gap,
        score: gap + PREF_WEIGHT * prefPenalty(chosen, mode),
        hit: mode === "default" ? 0 : chosen.filter(({ s }) => inWindow(s, mode)).length,
        total: chosen.length,
      });
      return;
    }

    // pick the most constrained course first (fewest options left)
    let bi = 0;
    for (let k = 1; k < remaining.length; k++) {
      if (remaining[k].secs.length < remaining[bi].secs.length) bi = k;
    }
    const cur = remaining[bi];
    const rest = remaining.filter((_, k) => k !== bi);

    for (const s of cur.secs) {
      // forward check: every other course must still have at least one usable section
      const next = [];
      let ok = true;
      for (const r of rest) {
        const secs = r.secs.filter((x) => !clash(x, s));
        if (!secs.length) {
          ok = false;
          break;
        }
        next.push({ code: r.code, secs });
      }
      if (!ok) continue;

      chosen.push({ code: cur.code, s });
      bt(next);
      chosen.pop();
      if (timedOut || results.length >= maxCombos) return;
    }
  };

  if (base.length) bt(base);
  results.sort((p, q) => p.score - q.score);
  return { list: results, timedOut };
}

const comboKey = (picks, codes) => codes.map((c) => c + ":" + (picks ? picks[c] : "")).join("|");

function CourseCard({ c, hue, open, onToggle, picked, clashOf, hideClash, onPick, onEdit, onRemove, onDrop }) {
  return (
    <div className={"course" + (open ? " open" : "")} style={{ "--h": hue }}>
      <button className="course-head" onClick={onToggle} aria-expanded={open}>
        <span className="bar" />
        <span className="c-main">
          <span className="c-top">
            <b>{c.code}</b>
            <em>{c.credit} cr</em>
          </span>
          <span className="c-title">{c.title}</span>
        </span>
        <span className={"pill" + (picked ? " on" : "")}>{picked ? `Sec ${picked}` : "Choose"}</span>
        <span className="chev" aria-hidden="true">▾</span>
      </button>
      {open && (
        <div className="sec-list">
          {c.sections.map((s) => {
            const sel = picked === s.sec;
            const clash = clashOf(c, s);
            if (hideClash && clash.length && !sel) return null;
            return (
              <button
                key={s.sec}
                className={"sec" + (sel ? " sel" : "") + (clash.length && !sel ? " dim" : "")}
                onClick={() => onPick(c.code, s.sec)}
                aria-pressed={sel}
              >
                <span className="sec-letter">{s.sec}</span>
                <span className="sec-info">
                  <span className="sec-fac">
                    {s.faculty || "TBA"}
                    {s.seats != null && <span className="seats">{s.seats} seats</span>}
                  </span>
                  <span className="sec-time">
                    {s.days.join(" ")} · {fmt(s.start)}–{fmt(s.end)}
                    {s.room ? ` · ${s.room}` : ""}
                  </span>
                  {clash.length > 0 && <span className="sec-clash">Clashes with {clash.join(", ")}</span>}
                </span>
              </button>
            );
          })}
          <div className="c-actions">
            {c.custom && (
              <button className="btn ghost sm" onClick={() => onEdit(c)}>
                <Icon name="edit" size={14} /> Edit
              </button>
            )}
            <button className="btn ghost sm danger" onClick={() => (c.custom ? onRemove(c) : onDrop(c))}>
              <Icon name="trash" size={14} /> Remove course
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function App() {
  const [catalogRaw, setCatalog] = useLocalStorage("cp-catalog", null); // cache of the selected department
  const [deptRaw, setDeptId] = useLocalStorage("cp-dept", "");
  const [addedRaw, setAdded] = useLocalStorage("cp-added", []); // course codes the student added
  const [customRaw, setCustom] = useLocalStorage("cp-custom", []);
  const [picksRaw, setPicks] = useLocalStorage("cp-picks", {});
  const [plansRaw, setPlans] = useLocalStorage("cp-plans", []);
  
  const [autoModeRaw, setAutoMode] = useLocalStorage("cp-auto-mode", "default");
  const [nameRaw, setProfileName] = useLocalStorage("cp-profile-name", "");
  const profileName = typeof nameRaw === "string" ? nameRaw.replace(/\s+/g, " ").trim().slice(0, 40) : "";
const autoMode = AUTO_MODES.some((m) => m.id === autoModeRaw) ? autoModeRaw : "default";

  const deptId = typeof deptRaw === "string" ? deptRaw : "";
  const added = Array.isArray(addedRaw) ? addedRaw.filter((x) => typeof x === "string") : [];
  const custom = Array.isArray(customRaw) ? customRaw : [];
  const picks = picksRaw && typeof picksRaw === "object" && !Array.isArray(picksRaw) ? picksRaw : {};
  const plans = Array.isArray(plansRaw) ? plansRaw : [];
  const title = profileName || "My Semester Routine";

  const base = useMemo(
    () => (catalogRaw && Array.isArray(catalogRaw.courses) && catalogRaw.program === deptId ? catalogRaw : EMPTY),
    [catalogRaw, deptId]
  );
  const courses = useMemo(() => [...base.courses, ...custom], [base, custom]); // everything that exists
  // "my courses" = the ones the student added (+ own custom courses); the routine is built from these only
  const myCourses = useMemo(() => {
    const byCode = new Map(base.courses.map((c) => [c.code, c]));
    return [...added.map((code) => byCode.get(code)).filter(Boolean), ...custom];
  }, [added, base, custom]);
  const items = useMemo(() => itemsFor(myCourses, picks), [myCourses, picks]);
    const autoRef = useRef({ sig: "", list: [], i: 0 });

  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || "dark");
  const [soundOn, setSoundOnState] = useState(() => isSoundOn());
  const [shared, setShared] = useState(null);
  const [open, setOpen] = useState(null);
  const [hideClash, setHideClash] = useState(false);
  const [query, setQuery] = useState("");
  const [formFor, setFormFor] = useState(undefined); // undefined closed, null new, course edit
  const [showPlans, setShowPlans] = useState(false);
  const [showIcs, setShowIcs] = useState(false);
  const [showAdmin, setShowAdmin] = useState(false);
    const [showGrad, setShowGrad] = useState(false);
const [showFee, setShowFee] = useState(false);
      const [showSync, setShowSync] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!menuOpen) return;
    const down = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false);
    };
    const key = (e) => e.key === "Escape" && setMenuOpen(false);
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("keydown", key);
    };
  }, [menuOpen]);
  const [detail, setDetail] = useState(null);
  const [toastMsg, setToastMsg] = useState("");
    const [allDepts, setDepts] = useState(null); // null = loading
  const [termRaw, setTermId] = useLocalStorage("cp-term", "fall26");
  const [stashRaw, setStash] = useLocalStorage("cp-term-saved", {});
  const termId = termRaw === "spring27" ? "spring27" : "fall26";
  useMemo(() => applyTerm(termId), [termId]);
  const depts = useMemo(
    () => allDepts && allDepts.filter((d) => termOf(d) === termId),
    [allDepts, termId]
  );
  // keep each trimester's selected courses separately
  const switchTerm = (id) => {
    const next = stashRaw?.[id] || {};
    setStash({ ...stashRaw, [termId]: { dept: deptId, added, picks } });
    setDeptId(next.dept || "");
    setAdded(next.added || []);
    setPicks(next.picks || {});
    setTermId(id);
  };
  const [loadingCat, setLoadingCat] = useState(false);
  const [netErr, setNetErr] = useState("");
  const tRef = useRef(0);

  // device sync: if another device saved newer data, load it once
  useEffect(() => {
    let alive = true;
    startSync().then((applied) => {
      if (alive && applied) window.location.reload();
    });
    return () => {
      alive = false;
    };
  }, []);

  const toast = useCallback((m) => {
    setToastMsg(m);
    clearTimeout(tRef.current);
    tRef.current = setTimeout(() => setToastMsg(""), 2300);
  }, []);

  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("cp-theme", next);
    } catch {}
    setTheme(next);
  }

  /* ---------- department list from the server ---------- */
  const loadList = useCallback(async () => {
    try {
      const r = await fetch("/api/catalog", { cache: "no-store" });
      if (!r.ok) throw new Error("bad");
      const d = await r.json();
      setDepts(Array.isArray(d.departments) ? d.departments : []);
      setNetErr("");
    } catch {
      setDepts((p) => p || []);
      setNetErr("Could not reach the server. Showing the last saved list.");
    }
  }, []);
  useEffect(() => {
    loadList();
  }, [loadList]);

  // load the selected department's courses (cached until the admin publishes a new version)
  useEffect(() => {
       if (!depts || !allDepts.length) return;
    if (!depts.some((d) => d.id === deptId)) {
      setDeptId(depts.length === 1 ? depts[0].id : "");
      return;
    }
    const meta = depts.find((d) => d.id === deptId);
    if (catalogRaw && catalogRaw.program === deptId && catalogRaw.updatedAt === meta.updatedAt) return;
    let alive = true;
    setLoadingCat(true);
    fetch(`/api/catalog?dept=${encodeURIComponent(deptId)}&v=${meta.updatedAt}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("bad"))))
      .then((cat) => {
        if (!alive) return;
        setCatalog({ program: cat.program, term: cat.term, courses: cat.courses, updatedAt: cat.updatedAt });
        const codes = new Set(cat.courses.map((c) => c.code));
        setAdded((a) => (Array.isArray(a) ? a : []).filter((code) => codes.has(code)));
        const all = [...cat.courses, ...custom];
        setPicks((p) => {
          const n = {};
          for (const [k, v] of Object.entries(p || {})) {
            const c = all.find((x) => x.code === k);
            if (c && c.sections.some((s) => s.sec === v)) n[k] = v;
          }
          return n;
        });
        setNetErr("");
      })
      .catch(() => alive && setNetErr("Could not load this department's list."))
      .finally(() => alive && setLoadingCat(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [depts, deptId]);

  // shared routine from URL hash
  useEffect(() => {
    let alive = true;
    const read = async () => {
      const m = window.location.hash.match(/^#r=(.+)$/);
      if (!m) {
        setShared(null);
        return;
      }
      const r = await decodeShare(m[1]);
      if (!alive) return;
      if (r) setShared(r);
      else {
        setShared(null);
        toast("This shared link is invalid");
      }
    };
    read();
    window.addEventListener("hashchange", read);
    return () => {
      alive = false;
      window.removeEventListener("hashchange", read);
    };
  }, [toast]);

  const shownItems = shared ? shared.items : items;
  const shownTitle = shared ? shared.title : title;
  const conf = useMemo(() => findConflicts(shownItems), [shownItems]);
  const pickedCredits = shownItems.reduce((s, i) => s + (Number(i.credit) || 0), 0);
  const totalCredits = myCourses.reduce((s, c) => s + (Number(c.credit) || 0), 0);
  const meta = depts && depts.find((d) => d.id === deptId);

  const addedSet = useMemo(() => new Set(added), [added]);
  const results = useMemo(() => {
    const q = query.trim().toLowerCase().replace(/\s+/g, " ");
    if (!q) return [];
    const qn = q.replace(/\s/g, "");
    return base.courses
      .filter((c) => c.code.toLowerCase().replace(/\s/g, "").includes(qn) || c.title.toLowerCase().includes(q))
      .slice(0, 30);
  }, [query, base]);

  const clashOf = (c, s) => {
    const codes = [];
    for (const it of items) if (it.code !== c.code && overlaps(it, s) && !codes.includes(it.code)) codes.push(it.code);
    return codes;
  };

  function toggleSound() {
  const next = !soundOn;
  setSoundOn(next);
  setSoundOnState(next);
  if (next) playTick("select"); 
}

function addCourse(code) {
  playTick("add");
  setAdded((a) => {
    const list = Array.isArray(a) ? a : [];
    return list.includes(code) ? list : [...list, code];
  });
  setOpen(code);
  toast(`${code} added`);
}

  function dropCourse(c) {
    setAdded((a) => (Array.isArray(a) ? a : []).filter((x) => x !== c.code));
    setPicks((p) => {
      const n = { ...(p || {}) };
      delete n[c.code];
      return n;
    });
    if (open === c.code) setOpen(null);
  }
    function removeAll() {
    if (!myCourses.length) return;
    if (!window.confirm(`Remove all ${myCourses.length} courses from your list?`)) return;
    playTick("deselect");
    setAdded([]);
    setCustom([]);
    setPicks({});
    setOpen(null);
    toast("All courses removed");
  }

function pick(code, sec) {
  playTick(picks[code] === sec ? "deselect" : "select");
  setPicks((p) => {
    const n = { ...(p && typeof p === "object" ? p : {}) };
    if (n[code] === sec) delete n[code];
    else n[code] = sec;
    return n;
  });
}
    function autoPlan() {
  const valid = myCourses.filter((c) => c.sections.length);
  if (!valid.length) return;

  const mode = autoMode;
  const codes = valid.map((c) => c.code).sort();
  // mode is part of the cache key, so switching mode rebuilds the list
  const sig =
    mode +
    "#" +
    valid
      .map((c) => c.code + "[" + c.sections.map((s) => `${s.sec}@${s.days.join("")}${s.start}-${s.end}`).join(",") + "]")
      .sort()
      .join("|");

  const st = autoRef.current;
  if (st.sig !== sig) {
    const built = buildAutoCombos(myCourses, mode);
    if (!built.list.length) {
      st.sig = ""; // don't cache a failed search
      window.alert(
        built.timedOut
          ? "Too many courses to check quickly. Try removing a course or two and run Auto plan again."
          : "No slot available. The courses you added can't fit together without a time clash. Remove a course or change a section and try again."
      );
      return;
    }
    st.sig = sig;
    st.list = built.list;
    st.i = 0;
  }

  const curKey = comboKey(picks, codes);
  let next = null;
  let wrapped = false;

  for (let tries = 0; tries < st.list.length; tries++) {
    if (st.i >= st.list.length) {
      st.i = 0;
      wrapped = true;
    }
    const cand = st.list[st.i++];
    if (comboKey(cand.picks, codes) !== curKey) {
      next = cand;
      break;
    }
  }

  if (!next) {
    toast("This is the only possible combination");
    return;
  }

  setPicks(next.picks);

  const label = mode === "morning" ? "Morning plan" : mode === "evening" ? "Evening plan" : "Auto plan";
  const gapTxt = next.gap === 0 ? "no gaps" : `total gap ${fmtDur(next.gap)}`;
  const fitTxt =
    mode === "default"
      ? ""
      : ` · ${next.hit}/${next.total} classes ${mode === "morning" ? "before" : "after"} 12:30 PM`;
  toast((wrapped ? "All combinations shown, starting over · " : `${label} ready · `) + gapTxt + fitTxt);
}

  function saveCustom(course, oldCode) {
    setCustom((list) => {
      const arr = Array.isArray(list) ? list : [];
      const i = arr.findIndex((x) => x.id === course.id);
      if (i >= 0) {
        const n = [...arr];
        n[i] = course;
        return n;
      }
      return [...arr, course];
    });
    setPicks((p) => {
      const n = { ...(p || {}) };
      if (oldCode && oldCode !== course.code) delete n[oldCode];
      n[course.code] = course.sections[0].sec;
      return n;
    });
    setFormFor(undefined);
    toast("Course saved");
  }

  function removeCustom(c) {
    setCustom((list) => (Array.isArray(list) ? list : []).filter((x) => x.id !== c.id));
    setPicks((p) => {
      const n = { ...(p || {}) };
      delete n[c.code];
      return n;
    });
  }

  async function share() {
    try {
      const payload = await encodeShare(shownTitle, shownItems);
      const url = `${window.location.origin}${window.location.pathname}#r=${payload}`;
      try {
        await navigator.clipboard.writeText(url);
        toast("Share link copied");
      } catch {
        window.prompt("Copy this link", url);
      }
    } catch {
      toast("Could not create the link");
    }
  }

  async function savePng(mode) {
    const node = document.querySelector(".capture");
    if (!node) return;
    const themeName = mode || document.documentElement.dataset.theme || "light";
    let clone;
    try {
      const { toPng } = await import("html-to-image");
      clone = node.cloneNode(true);
      clone.classList.remove("theme-light", "theme-dark");
      clone.classList.add("theme-" + themeName);
      Object.assign(clone.style, { position: "fixed", left: "-10000px", top: "0", width: node.offsetWidth + "px" });
      document.body.appendChild(clone);
      const bg = getComputedStyle(clone).getPropertyValue("--card").trim() || (themeName === "dark" ? "#12152a" : "#ffffff");
      const url = await toPng(clone, {
        pixelRatio: 2,
        backgroundColor: bg,
        cacheBust: true,
        style: { position: "static", left: "auto", top: "auto", margin: "0" },
      });
      const a = document.createElement("a");
      a.href = url;
      a.download = `${slug(shownTitle)}-${themeName}.png`;
      a.click();
    } catch {
      toast("Could not create the PNG");
    } finally {
      if (clone) clone.remove();
    }
  }

  function closeShared() {
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    setShared(null);
  }

  function adoptShared() {
    if (!shared) return;
    const nextCustom = [...custom];
    const nextPicks = {};
    const nextAdded = [];
    const all = () => [...base.courses, ...nextCustom];
    const sameSec = (it) => (s) =>
      s.sec === it.section &&
      [...s.days].sort().join() === [...it.days].sort().join() &&
      s.start === it.start &&
      s.end === it.end;
    for (const it of shared.items) {
      const find = (code) => all().find((c) => c.code === code && c.sections.some(sameSec(it)));
      let c = find(it.code) || find(it.code + " (shared)");
      if (c) {
        nextPicks[c.code] = it.section;
        if (!c.custom && !nextAdded.includes(c.code)) nextAdded.push(c.code);
        continue;
      }
      let code = it.code;
      if (all().some((x) => x.code === code)) {
        code = it.code + " (shared)";
        let n = 2;
        while (all().some((x) => x.code === code)) code = `${it.code} (shared ${n++})`;
      }
      nextCustom.push({
        id: uid(),
        code,
        title: it.title,
        credit: it.credit,
        custom: true,
        sections: [
  {
    sec: it.section,
    faculty: it.faculty,
    facultyInitial: it.facultyInitial || "",
    days: it.days,
    start: it.start,
    end: it.end,
    room: it.room,
    seats: null,
  },
],
      });
      nextPicks[code] = it.section;
    }
    setCustom(nextCustom);
    setAdded(nextAdded);
    setPicks(nextPicks);
    
    closeShared();
    toast("Routine copied to your planner");
  }

  const hueOf = (code) => HUES[Math.max(0, myCourses.findIndex((c) => c.code === code)) % 8];

  const emptyTitle =
    loadingCat || depts === null
      ? "Loading course list…"
      : !depts.length
      ? "No course list yet"
      : !deptId
      ? "Choose your department"
      : "Add your courses";
    const emptyText =
    !depts || loadingCat
      ? ""
      : !depts.length
      ? "The course list has not been published yet."
      : !deptId
      ? "Select your department above."
      : "Search by code or name, e.g. CSE 3521.";

  return (
    <div className="app">
               {profileName && (
  <p className="welcome">
    <i className="welcome-dot" aria-hidden="true" />
    <span className="welcome-t">Welcome</span>
    <b>{profileName}</b>
  </p>
)}   
      <header className="hdr">
                    <div className="brand">
          <div className="logo" aria-hidden="true">
            <img src={uiuLogo} alt="" />
          </div>
          <div className="brand-t">
            <h1>
              Plan your
              <br />
              <span className="accent-text">Academic journey</span>
            </h1>
          </div>
        </div>  
                <div className="hdr-actions">
          <button className="icon-btn" onClick={toggleTheme} aria-label="Toggle light and dark theme">
            <Icon name={theme === "dark" ? "sun" : "moon"} />
          </button>

          <button
            className="icon-btn"
            onClick={toggleSound}
            aria-label={soundOn ? "Mute click sounds" : "Unmute click sounds"}
            aria-pressed={soundOn}
          >
            <Icon name={soundOn ? "volume" : "volumeOff"} />
          </button>

                    <div className="more" ref={menuRef}>
            <button
              className="icon-btn more-btn"
              onClick={() => setMenuOpen((o) => !o)}
              aria-label="More options"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
            >
              <span className="dots" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
            </button>
            {menuOpen && (
              <div className="more-menu" role="menu">
                <button
                  className="more-item"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    setShowAdmin(true);
                  }}
                >
                  <Icon name="lock" size={16} /> Admin
                </button>
                                <button
                  className="more-item"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    setShowGrad(true);
                  }}
                >
                  <Icon name="cap" size={16} /> Graduation Tracker
                </button>
                <button
                  className="more-item"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    setShowFee(true);
                  }}
                >
                  <Icon name="calc" size={16} /> Fee Calculator
                </button>
                <button
                  className="more-item"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    setShowSync(true);
                  }}
                >
                  <Icon name="sync" size={16} /> Sync
                  {getCode() && <span className="more-badge">On</span>}
                </button>
              </div>
            )}
          </div>
        </div>
      </header>
            <CampusHero />

      <section className="stats" aria-label="Summary">
        <div className="stat card">
          <span className="stat-l">Credits</span>
          <span className="stat-v">
            {pickedCredits} / {totalCredits}
          </span>
        </div>
        <div className="stat card">
         <span className="stat-l">
  Courses<span className="stat-x"> picked</span>
</span>
          <span className="stat-v">
            {shownItems.length} / {myCourses.length}
          </span>
        </div>
        <div className={"stat card " + (conf.pairs.length ? "bad" : "good")}>
          <span className="stat-l">Conflicts</span>
          <span className="stat-v">{conf.pairs.length}</span>
        </div>
      </section>

      {conf.pairs.length > 0 && (
        <div className="alert" role="alert">
          <Icon name="warn" />
          <div>
            {conf.pairs.map((p, i) => (
              <div key={i}>
                {p.a.code} overlaps with {p.b.code} on {p.shared.join(", ")}
              </div>
            ))}
          </div>
        </div>
      )}

      {shared && (
        <div className="banner">
          <div>
            <b>Shared routine</b> — You are viewing “{shared.title}”. Your own planner is unchanged.
          </div>
          <div className="banner-btns">
            <button className="btn primary sm" onClick={adoptShared}>
              Use as my routine
            </button>
            <button className="btn ghost sm" onClick={closeShared}>
              Close
            </button>
          </div>
        </div>
      )}

      <main className="layout">
        <aside className="card sidebar">
                              <div className="cp-head">
            <div className="cp-title">
              <h2>Courses</h2>
              {myCourses.length > 0 && <span className="cp-count">{myCourses.length}</span>}
            </div>
            <button className="btn primary sm cp-generate" onClick={autoPlan} disabled={!myCourses.length}>
              <Icon name="spark" size={13} /> Auto plan
            </button>
          </div>

          <div className="cp-auto">
            <p className="cp-label">
              <Icon name="spark" size={13} /> Plan style
            </p>

            <div
              className="cp-seg"
              role="group"
              aria-label="Auto plan priority"
              style={{ "--i": Math.max(0, AUTO_MODES.findIndex((m) => m.id === autoMode)) }}
            >
              {AUTO_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  aria-pressed={autoMode === m.id}
                  onClick={() => {
                    setAutoMode(m.id);
                    playTick("select");
                  }}
                >
                  <Icon name={m.icon} size={14} />
                  {m.name}
                </button>
              ))}
            </div>

                        <p className="cp-hint" key={autoMode}>
              {AUTO_MODES.find((m) => m.id === autoMode).hint}
            </p>
          </div>

          <div className="cp-section">
           
                     <div style={{ display: "grid", gap: 8 }}>
              <FeeSelect
                ariaLabel="Trimester"
                value={termId}
                options={TERM_LIST.map((t) => ({ value: t.id, label: t.label }))}
                onChange={(id) => {
                  if (id !== termId) switchTerm(id);
                }}
              />
              <FeeSelect
                ariaLabel="Department"
                value={deptId}
                options={[
                  {
                    value: "",
                    label: depts === null ? "Loading…" : depts.length ? "Select department" : "No lists published yet",
                  },
                  ...(depts || []).map((d) => ({
                    value: d.id,
                    label:
                      d.term && !d.id.toLowerCase().includes(String(d.term).toLowerCase())
                        ? `${d.id} · ${d.term}`
                        : d.id,
                  })),
                ]}
                onChange={setDeptId}
              />
            </div>
            {meta && (
              <p className="cp-meta">
                Updated {new Date(meta.updatedAt).toLocaleDateString()} · {meta.count} courses
              </p>
            )}

            {netErr && (
              <div className="notice" style={{ marginTop: 8 }}>
                {netErr}
              </div>
            )}

            {base.courses.length > 0 && (
              <>
                <div className="cp-search">
                  <Icon name="search" size={16} />
                  <input
                    type="search"
                    placeholder="Search by code or name"
                    aria-label="Search courses to add"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </div>
                {query.trim() && (
                  <div className="results">
                    {results.length === 0 && (
                      <p className="muted small" style={{ padding: 10 }}>
                        No course found.
                      </p>
                    )}
                    {results.map((c) => {
                      const isAdded = addedSet.has(c.code);
                      return (
                        <div className="result" key={c.code}>
                          <div className="result-info">
                            <b>{c.code}</b>
                            <span>{c.title}</span>
                            <em>
                              {c.credit} cr · {c.sections.length} sections
                            </em>
                          </div>
                          <button className="btn primary sm" onClick={() => addCourse(c.code)} disabled={isAdded}>
                            {isAdded ? "✓ Added" : "+ Add"}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>

          <div className="cp-options">
                        <div className="cp-switch">
              <button
                type="button"
                role="switch"
                aria-checked={hideClash}
                aria-label="Hide clashing sections"
                className="track"
                onClick={() => setHideClash(!hideClash)}
              />
              <span>Hide clashes</span>
            </div>
            <div className="cp-actions">
              <button className="cp-link" onClick={() => setFormFor(null)}>
                <Icon name="plus" size={13} /> Custom
              </button>
              <button className="cp-link" onClick={() => setPicks({})}>
                Reset
              </button>
                            <button className="cp-link danger" onClick={removeAll} disabled={!myCourses.length}>
                <Icon name="trash" size={13} /> Remove all
              </button>
            </div>
          </div>

          {myCourses.length > 0 && (
            <div className="cp-list-head">
              <span>My courses</span>
            </div>
          )}
          <div className="course-list">
            {myCourses.map((c, i) => (
              <CourseCard
                key={(c.id || "") + c.code}
                c={c}
                hue={HUES[i % 8]}
                open={open === c.code}
                onToggle={() => setOpen(open === c.code ? null : c.code)}
                picked={picks[c.code]}
                clashOf={clashOf}
                hideClash={hideClash}
                onPick={pick}
                onEdit={(course) => setFormFor(course)}
                onRemove={removeCustom}
                onDrop={dropCourse}
              />
            ))}
            {myCourses.length === 0 && (
              <div className="empty">
                <b>{emptyTitle}</b>
                {emptyText && <p className="muted small">{emptyText}</p>}
              </div>
            )}
          </div>
        </aside>

        <section className="card routine-card">
          <div className="toolbar">
            
            <div className="tb-btns">
              <button className="btn ghost sm" onClick={() => setShowPlans(true)}>
                <Icon name="bookmark" size={14} /> Routines ({plans.length})
              </button>
              <button className="btn ghost sm" onClick={share} disabled={!shownItems.length}>
                <Icon name="link" size={14} /> Share
              </button>
              <button className="btn ghost sm" onClick={() => setShowIcs(true)} disabled={!shownItems.length}>
                <Icon name="calendar" size={14} /> .ics
              </button>
              <button className="btn ghost sm" onClick={() => window.print()}>
                <Icon name="printer" size={14} /> PDF
              </button>
                            <button className="btn primary sm" onClick={() => savePng(theme)}>
                <Icon name="download" size={14} /> Download Routine
              </button>
            </div>
          </div>
          <div className="rt-scroll">
            <Routine items={shownItems} conflictIds={conf.ids} title={shownTitle} onSelect={setDetail} />
          </div>
        </section>
      </main>

     <footer
  className="foot"
  style={{
    marginTop: "50px",
    paddingTop: "20px",
    paddingBottom: "8px",
    transform: "translateY(20px)",
    fontSize: "10px",
  }}
>
  <p style={{ margin: 0, lineHeight: 1.4 }}>
    Developed by{" "}
    <a
      href="https://my-portfolio-eta-seven-hrcv9gnzaf.vercel.app/"
      target="_blank"
      rel="noopener noreferrer"
      style={{
        color: "var(--accent)",
        textDecoration: "none",
        fontWeight: 600,
        whiteSpace: "nowrap",
        fontSize: "10px",
      }}
    >
      Shibli Noman Arnob
    </a>
  </p>
</footer>

      {formFor !== undefined && (
        <CourseForm courses={courses} editing={formFor} onSave={saveCustom} onClose={() => setFormFor(undefined)} />
      )}
            {showSync && (
        <SyncModal
          name={nameRaw && typeof nameRaw === "string" ? nameRaw : ""}
          onName={setProfileName}
          toast={toast}
          onClose={() => setShowSync(false)}
        />
      )}
      {showAdmin && (
        <Suspense fallback={null}>
          <AdminModal departments={depts || []} onClose={() => setShowAdmin(false)} onPublished={loadList} />
        </Suspense>
      )}
             {showGrad && (
        <Suspense fallback={null}>
          <GraduationTracker
            offered={base.courses.map((c) => c.code)}
            added={added}
            onAddToPlanner={addCourse}
            onClose={() => setShowGrad(false)}
          />
        </Suspense>
      )}
      {showFee && (
        <Suspense fallback={null}>
          <FeeCalculator toast={toast} onClose={() => setShowFee(false)} />
        </Suspense>
      )}
      {showPlans && (
        <PlansModal
          courses={courses}
          picks={picks}
          plans={plans}
          setPlans={setPlans}
          readOnly={!!shared}
          currentTitle={title}
          onLoad={(p) => {
            const codes = Object.keys(p.picks || {});
            setAdded(codes.filter((code) => base.courses.some((c) => c.code === code)));
            setPicks({ ...p.picks });
            
            if (shared) closeShared();
            setShowPlans(false);
            toast("Routine loaded");
          }}
          toast={toast}
          onClose={() => setShowPlans(false)}
        />
      )}
      {showIcs && <IcsDialog items={shownItems} title={shownTitle} onClose={() => setShowIcs(false)} />}
      {detail && (
        <ClassDetail
          item={detail}
          courses={courses}
          items={shownItems}
          readOnly={!!shared}
          hueOf={hueOf}
          onSwap={(code, sec) => {
            setPicks((p) => ({ ...(p || {}), [code]: sec }));
            setDetail(null);
          }}
          onRemove={(code) => {
            pick(code, picks[code]);
            setDetail(null);
          }}
          onClose={() => setDetail(null)}
        />
      )}
      {toastMsg && (
        <div className="toast" role="status" key={toastMsg}>
          {toastMsg}
        </div>
      )}
    </div>
  );
}