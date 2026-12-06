import { useEffect, useRef, useState } from 'react';
import { applyShare, fullValue } from '../model/calc';
import { formatMoney } from '../model/money';
import { currentMonth } from '../model/months';
import type { Category } from '../model/types';
import { useAppStore } from '../store/useAppStore';
import { useBudgetStore, useData } from '../store/useBudgetStore';

/** Sets what % of a shared bill you pay. */
export function SplitDialog({ category, onClose }: { category: Category; onClose: () => void }) {
  const data = useData();
  const updateCategory = useBudgetStore((s) => s.updateCategory);
  const showToast = useAppStore((s) => s.showToast);
  const [draft, setDraft] = useState(String(category.splitShare ?? 50));
  const inputRef = useRef<HTMLInputElement>(null);
  const currency = data.settings.currency;

  const share = Number(draft);
  const valid = draft.trim() !== '' && Number.isFinite(share) && share > 0 && share < 100;
  // Preview with this month's bill if there is one, otherwise a round example.
  const thisMonth = fullValue(data, currentMonth(), category.id);
  const example = thisMonth > 0 ? thisMonth : 100_00;
  const yours = valid ? applyShare(example, share) : 0;

  useEffect(() => {
    inputRef.current?.select();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const save = () => {
    if (!valid) return;
    const rounded = Math.round(share * 10) / 10;
    updateCategory(category.id, { splitShare: rounded });
    showToast(`${category.name} is split: you pay ${rounded}%. Enter the full bill and the budget counts your share.`);
    onClose();
  };

  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="split-title"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <h2 id="split-title">Split {category.name}</h2>
        <p className="muted">Keep entering the full bill. The budget only counts your share of it.</p>
        <label className="label">
          Your share
          <span className="percent-field">
            <input
              ref={inputRef}
              className="field num"
              type="number"
              min={1}
              max={99}
              step={1}
              aria-invalid={!valid}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
            %
          </span>
          <span className="hint">Your partner pays {valid ? `${Math.round((100 - share) * 10) / 10}%` : 'the rest'}</span>
        </label>
        <p className={valid ? 'split-preview' : 'split-preview is-over'}>
          {valid
            ? `${thisMonth > 0 ? 'This month’s' : 'A'} ${formatMoney(example, currency)} bill: you pay ${formatMoney(yours, currency)} and your partner pays ${formatMoney(example - yours, currency)}.`
            : 'Enter a share between 1% and 99%.'}
        </p>
        <div className="dialog-actions">
          {category.splitShare !== undefined && (
            <button
              type="button"
              className="btn btn-quiet btn-danger"
              onClick={() => {
                updateCategory(category.id, { splitShare: undefined });
                onClose();
              }}
            >
              Stop splitting
            </button>
          )}
          <span className="tour-spacer" />
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={!valid}>
            Save split
          </button>
        </div>
      </form>
    </div>
  );
}
