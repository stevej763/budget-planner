import { useEffect, useState } from 'react';
import { beforePlanLabel, ISA_TYPE_LABELS } from '../model/isa';
import { parseMoney, penceToInput } from '../model/money';
import type { Category, IsaType } from '../model/types';
import { useAppStore } from '../store/useAppStore';
import { useBudgetStore, useData } from '../store/useBudgetStore';

const TYPES: IsaType[] = ['stocks', 'cash', 'lifetime', 'innovative'];

/** Tags a category as an ISA so its payments count towards the yearly allowance. */
export function IsaDialog({ category, onClose }: { category: Category; onClose: () => void }) {
  const data = useData();
  const updateCategory = useBudgetStore((s) => s.updateCategory);
  const showToast = useAppStore((s) => s.showToast);
  const [type, setType] = useState<IsaType>(category.isa?.type ?? 'stocks');
  const [before, setBefore] = useState(category.isa?.paidBeforePlan ? penceToInput(category.isa.paidBeforePlan) : '');
  const beforeLabel = beforePlanLabel(data.settings.startMonth);
  const parsedBefore = parseMoney(before);
  const invalid = before.trim() !== '' && (parsedBefore === null || parsedBefore < 0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const save = () => {
    if (invalid) return;
    updateCategory(category.id, { isa: { type, ...(parsedBefore ? { paidBeforePlan: parsedBefore } : {}) } });
    showToast(`${category.name} now counts towards your ISA allowance. Track it on the Goals page.`);
    onClose();
  };

  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="isa-title"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <h2 id="isa-title">{category.name} is an ISA</h2>
        <p className="muted">
          Money you assign here counts towards your £20,000 allowance for each tax year, 6 April to 5 April.
        </p>
        <fieldset className="radio-list">
          <legend className="label">Type of ISA</legend>
          {TYPES.map((t) => (
            <label key={t} className="check">
              <input type="radio" name="isa-type" checked={type === t} onChange={() => setType(t)} autoFocus={type === t} />
              <span>
                {ISA_TYPE_LABELS[t]}
                {t === 'lifetime' && <span className="hint">Also limited to £4,000 a year</span>}
              </span>
            </label>
          ))}
        </fieldset>
        {beforeLabel && (
          <label className="label">
            {beforeLabel}
            <input
              className="field field-money"
              inputMode="decimal"
              placeholder="£0"
              aria-invalid={invalid}
              value={before}
              onChange={(e) => setBefore(e.target.value)}
            />
            <span className="hint">Before your plan started, so the budget doesn’t know about it</span>
          </label>
        )}
        <div className="dialog-actions">
          {category.isa && (
            <button
              type="button"
              className="btn btn-quiet btn-danger"
              onClick={() => {
                updateCategory(category.id, { isa: undefined });
                onClose();
              }}
            >
              Not an ISA
            </button>
          )}
          <span className="tour-spacer" />
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={invalid}>
            Save
          </button>
        </div>
      </form>
    </div>
  );
}
