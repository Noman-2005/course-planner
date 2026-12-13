import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Icon from "./Icon.jsx";
import { useEscape } from "./utils.js";
import "./FeeSelect.css";

/*
  Custom dropdown that replaces the native <select>, so the open list matches the app theme.
  options: [{ value, label, sub?, badge?, group? }]
*/

function Popover({ anchor, options, value, onPick, onClose }) {
  useEscape(onClose); // Esc closes only the list, not the whole modal
  const ref = useRef(null);
  const [pos, setPos] = useState(null);
  const [active, setActive] = useState(() => Math.max(0, options.findIndex((o) => o.value === value)));

  // place the list under (or above) the trigger, and keep it attached while scrolling
  useLayoutEffect(() => {
    const place = () => {
      const r = anchor.getBoundingClientRect();
      const vh = window.innerHeight;
      const below = vh - r.bottom - 12;
      const above = r.top - 12;
      const want = 340;
      const up = below < Math.min(want, 220) && above > below;
      setPos({
        left: r.left,
        width: r.width,
        maxH: Math.max(160, Math.min(want, up ? above : below)),
        top: up ? undefined : r.bottom + 6,
        bottom: up ? vh - r.top + 6 : undefined,
      });
    };
    place();
    const onScroll = (e) => {
      if (ref.current && ref.current.contains(e.target)) return;
      place();
    };
    window.addEventListener("resize", place);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [anchor]);

  // close on outside click, keyboard navigation
  useEffect(() => {
    const down = (e) => {
      if (ref.current && ref.current.contains(e.target)) return;
      if (anchor.contains(e.target)) return;
      onClose();
    };
    const key = (e) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActive((i) => Math.min(options.length - 1, i + 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActive((i) => Math.max(0, i - 1));
      } else if (e.key === "Enter") {
        e.preventDefault();
        onPick(options[active].value);
      } else if (e.key === "Tab") {
        onClose();
      }
    };
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("keydown", key);
    };
  }, [anchor, options, active, onPick, onClose]);

  // keep the active option visible
  useEffect(() => {
    const el = ref.current && ref.current.querySelector(`[data-i="${active}"]`);
    if (el) el.scrollIntoView({ block: "nearest" });
  }, [active, pos]);

  if (!pos) return null;

  let lastGroup = null;
  return createPortal(
    <div
      ref={ref}
      className={"fs-pop" + (pos.bottom != null ? " up" : "")}
      role="listbox"
      style={{ left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, maxHeight: pos.maxH }}
    >
      {options.map((o, i) => {
        const head = o.group && o.group !== lastGroup ? <div className="fs-group">{o.group}</div> : null;
        lastGroup = o.group || lastGroup;
        const sel = o.value === value;
        return (
          <div key={o.value}>
            {head}
            <button
              type="button"
              role="option"
              aria-selected={sel}
              data-i={i}
              className={"fs-opt" + (sel ? " sel" : "") + (i === active ? " act" : "")}
              onMouseEnter={() => setActive(i)}
              onClick={() => onPick(o.value)}
            >
              <span className="fs-text">
                <span className="fs-title">{o.label}</span>
                {o.sub && <span className="fs-sub">{o.sub}</span>}
              </span>
              {o.badge && <span className="fs-badge">{o.badge}</span>}
              <span className="fs-tick" aria-hidden="true">
                {sel && <Icon name="check" size={16} />}
              </span>
            </button>
          </div>
        );
      })}
    </div>,
    document.body
  );
}

export default function FeeSelect({ value, options, onChange, ariaLabel }) {
  const [open, setOpen] = useState(false);
  const btn = useRef(null);
  const cur = options.find((o) => o.value === value) || options[0];

  return (
    <>
      <button
        ref={btn}
        type="button"
        className={"fs-trigger" + (open ? " open" : "")}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="fs-text">
          <span className="fs-title">{cur.label}</span>
          {cur.sub && <span className="fs-sub">{cur.sub}</span>}
        </span>
        {cur.badge && <span className="fs-badge">{cur.badge}</span>}
        <span className="fs-chev" aria-hidden="true" />
      </button>
      {open && (
        <Popover
          anchor={btn.current}
          options={options}
          value={value}
          onPick={(v) => {
            onChange(v);
            setOpen(false);
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}