import { useId, useState } from 'react';
import { formatMonth, type Month } from '../model/months';
import { MAX_NOTE } from '../model/validate';
import { useBudgetStore } from '../store/useBudgetStore';
import { Popover } from './ui';

/** Small popover by a cell for writing why an amount is what it is. */
export function NoteEditor({
  anchor,
  month,
  targetId,
  rowName,
  existing,
  onClose,
}: {
  anchor: HTMLElement | null;
  month: Month;
  targetId: string;
  rowName: string;
  existing: string | undefined;
  onClose: () => void;
}) {
  const setNote = useBudgetStore((s) => s.setNote);
  const [text, setText] = useState(existing ?? '');
  const titleId = useId();
  const save = () => {
    if (text.trim() !== (existing ?? '')) setNote(month, targetId, text);
    onClose();
  };

  return (
    <Popover anchor={anchor} labelledBy={titleId} onClose={onClose}>
      <form
        className="note-editor"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <h2 id={titleId} className="popover-title">
          {rowName}, {formatMonth(month, 'long')}
        </h2>
        <textarea
          className="field note-text"
          aria-label="Note"
          placeholder="e.g. Higher because of the cold snap, or what a one-off cost was for"
          maxLength={MAX_NOTE}
          rows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              save();
            }
          }}
        />
        <div className="dialog-actions">
          {existing && (
            <button
              type="button"
              className="btn btn-quiet btn-danger"
              onClick={() => {
                setNote(month, targetId, '');
                onClose();
              }}
            >
              Remove note
            </button>
          )}
          <span className="tour-spacer" />
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary">
            Save note
          </button>
        </div>
      </form>
    </Popover>
  );
}
