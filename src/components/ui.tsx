import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { formatMoney, parseMoney, penceToInput } from '../model/money';
import type { Month } from '../model/months';
import type { Pence } from '../model/types';
import { useData } from '../store/useBudgetStore';

/** Text input for an amount that commits on blur or Enter and reverts on Escape. */
export function MoneyInput({
  value,
  onCommit,
  label,
  allowEmpty = false,
}: {
  value: Pence | undefined;
  onCommit: (v: Pence | undefined) => void;
  label: string;
  allowEmpty?: boolean;
}) {
  const { settings } = useData();
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? (value === undefined ? '' : formatMoney(value, settings.currency));

  const commit = () => {
    if (draft === null) return;
    const parsed = parseMoney(draft);
    setDraft(null);
    if (parsed === null && !allowEmpty) return;
    const next = parsed ?? undefined;
    if (next !== value) onCommit(next);
  };

  return (
    <input
      className="field field-money"
      aria-label={label}
      inputMode="decimal"
      value={shown}
      onFocus={(e) => {
        setDraft(value === undefined ? '' : penceToInput(value));
        requestAnimationFrame(() => e.target.select());
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          setDraft(null);
          requestAnimationFrame(() => (e.target as HTMLInputElement).blur());
        }
      }}
    />
  );
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Month picker built from two selects (Safari has no native month input). */
export function MonthSelect({
  value,
  onChange,
  label,
  fromYear,
  toYear,
}: {
  value: Month;
  onChange: (m: Month) => void;
  label: string;
  fromYear?: number;
  toYear?: number;
}) {
  const [y, m] = value.split('-');
  const year = Number(y);
  const start = Math.min(fromYear ?? year - 2, year);
  const end = Math.max(toYear ?? year + 8, year);
  return (
    <span className="month-select" role="group" aria-label={label}>
      <select className="field" aria-label={`${label} month`} value={m} onChange={(e) => onChange(`${y}-${e.target.value}`)}>
        {MONTH_NAMES.map((name, i) => (
          <option key={name} value={String(i + 1).padStart(2, '0')}>
            {name}
          </option>
        ))}
      </select>
      <select className="field" aria-label={`${label} year`} value={y} onChange={(e) => onChange(`${e.target.value}-${m}`)}>
        {Array.from({ length: end - start + 1 }, (_, i) => start + i).map((yr) => (
          <option key={yr}>{yr}</option>
        ))}
      </select>
    </span>
  );
}

/** Text that turns into an input on double-click (or when `editing` is forced on). */
export function InlineText({
  value,
  onCommit,
  editing,
  onEditingChange,
  className,
  label,
}: {
  value: string;
  onCommit: (v: string) => void;
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
  className?: string;
  label: string;
}) {
  const [draft, setDraft] = useState(value);
  const done = useRef(false);
  useEffect(() => {
    if (editing) {
      setDraft(value);
      done.current = false;
    }
  }, [editing, value]);

  if (!editing) {
    return (
      <span className={className} onDoubleClick={() => onEditingChange(true)} title="Double-click to rename">
        {value}
      </span>
    );
  }
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    const name = draft.trim();
    if (save && name && name !== value) onCommit(name);
    onEditingChange(false);
  };
  return (
    <input
      className="field inline-field"
      aria-label={label}
      autoFocus
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={(e) => e.target.select()}
      onBlur={() => finish(true)}
      onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter') finish(true);
        if (e.key === 'Escape') finish(false);
        e.stopPropagation();
      }}
    />
  );
}

export interface MenuItem {
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  danger?: boolean;
  separatorBefore?: boolean;
}

/** Floating menu anchored at a screen position; closes on outside click, Escape or selection. */
export function Menu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({
      x: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)),
      y: Math.max(8, Math.min(y, window.innerHeight - r.height - 8)),
    });
    el.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  }, [x, y]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const buttons = [...(ref.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    buttons[(i + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
  };

  return (
    <div ref={ref} className="menu" role="menu" style={{ left: pos.x, top: pos.y }} onKeyDown={onKeyDown}>
      {items.map((item) => (
        <div key={item.label}>
          {item.separatorBefore && <hr />}
          <button
            role="menuitem"
            className={item.danger ? 'danger' : undefined}
            disabled={item.disabled}
            onClick={() => {
              onClose();
              item.onSelect();
            }}
          >
            {item.label}
          </button>
        </div>
      ))}
    </div>
  );
}

export function useMenu() {
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const close = useRef(() => setMenu(null)).current;
  const element = menu ? <Menu {...menu} onClose={close} /> : null;
  return { open: (x: number, y: number, items: MenuItem[]) => setMenu({ x, y, items }), element };
}

export function Money({ value, className }: { value: Pence; className?: string }) {
  const { settings } = useData();
  return <span className={`num ${className ?? ''}`}>{formatMoney(value, settings.currency)}</span>;
}

/** Floating panel anchored under a button; closes on outside click, Escape or resize, then refocuses the button. */
export function Popover({
  anchor,
  labelledBy,
  onClose,
  children,
}: {
  anchor: HTMLElement | null;
  labelledBy: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !anchor) return;
    const a = anchor.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    setPos({
      x: Math.max(8, Math.min(a.left, window.innerWidth - r.width - 8)),
      y: Math.max(8, Math.min(a.bottom + 6, window.innerHeight - r.height - 8)),
    });
    el.querySelector<HTMLElement>('textarea, input, button, a[href]')?.focus();
  }, [anchor]);

  useEffect(() => {
    const close = () => {
      onClose();
      anchor?.focus();
    };
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      // Clicks on the anchor are left to its own toggle.
      if (!ref.current?.contains(target) && !anchor?.contains(target)) onClose();
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onClose);
    };
  }, [anchor, onClose]);

  return (
    <div
      ref={ref}
      className="popover"
      role="dialog"
      aria-labelledby={labelledBy}
      style={pos ? { left: pos.x, top: pos.y } : { left: -9999, top: 0 }}
    >
      {children}
    </div>
  );
}

/** A small status button that opens a popover with the details. */
export function PillPopover({
  tone,
  label,
  title,
  children,
}: {
  tone: 'warn' | 'danger';
  label: string;
  title: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      <button
        ref={buttonRef}
        className={`pill pill-${tone}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {label}
      </button>
      {open && (
        <Popover anchor={buttonRef.current} labelledBy={titleId} onClose={close}>
          <h2 id={titleId} className="popover-title">
            {title}
          </h2>
          {children}
        </Popover>
      )}
    </>
  );
}
