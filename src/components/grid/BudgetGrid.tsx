import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import {
  assignState,
  cellValue,
  fullValue,
  groupTotal,
  hasOverride,
  isConfirmed,
  isEstimate,
  leftToAssign,
  monthIncome,
  recurringValue,
} from '../../model/calc';
import { formatAmount, formatMoney, parseMoney, penceToInput } from '../../model/money';
import { currentMonth, formatMonth, type Month } from '../../model/months';
import { assignmentKey, type Category, type Group, type Pence } from '../../model/types';
import { useAppStore } from '../../store/useAppStore';
import { useBudgetStore, useData } from '../../store/useBudgetStore';
import { ISA_TAGS, ISA_TYPE_LABELS } from '../../model/isa';
import { IsaDialog } from '../IsaDialog';
import { NoteEditor } from '../NoteEditor';
import { SplitDialog } from '../SplitDialog';
import { InlineText, useMenu, type MenuItem } from '../ui';

interface Sel {
  rowId: string;
  month: Month;
}

interface Editing extends Sel {
  draft: string;
  /** The draft is added to the cell's current amount instead of replacing it. */
  adding?: boolean;
}

const byOrder = <T extends { order: number }>(a: T, b: T) => a.order - b.order;

/** The extra column after the months: a total, the change between two months, or nothing. */
export type GridSummary = 'total' | 'change' | 'none';

/** Signed difference for the Change column: "+8.20", "−40", or "–" when nothing changed. */
function formatChange(diff: Pence): string {
  if (diff === 0) return '–';
  return `${diff > 0 ? '+' : '−'}${formatAmount(Math.abs(diff))}`;
}

function SummaryCell({ summary, values }: { summary: GridSummary; values: Pence[] }) {
  if (summary === 'none') return null;
  if (summary === 'total') return <td className="cell total">{formatAmount(values.reduce((a, b) => a + b, 0))}</td>;
  return <td className="cell total change">{formatChange(values[values.length - 1] - values[0])}</td>;
}

export function BudgetGrid({ months, summary }: { months: Month[]; summary: GridSummary }) {
  const data = useData();
  const store = useBudgetStore();
  const { collapsedGroups, toggleGroup, showToast, pendingAdd } = useAppStore();
  const menu = useMenu();
  const gridRef = useRef<HTMLDivElement>(null);
  const [sel, setSel] = useState<Sel | null>(null);
  const [editing, setEditingState] = useState<Editing | null>(null);
  // Mirrors `editing` synchronously so a blur that follows Enter/Tab doesn't commit twice.
  const editingRef = useRef<Editing | null>(null);
  const setEditing = (e: Editing | null) => {
    editingRef.current = e;
    setEditingState(e);
  };
  const [renaming, setRenaming] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null); // group id, 'income' or 'group'
  const [splitting, setSplitting] = useState<Category | null>(null);
  const [isaFor, setIsaFor] = useState<Category | null>(null);
  const [noteFor, setNoteFor] = useState<Sel | null>(null);
  const today = currentMonth();

  useEffect(() => {
    if (!pendingAdd) return;
    setAdding(pendingAdd);
    useAppStore.setState({ pendingAdd: null });
  }, [pendingAdd]);

  const currency = data.settings.currency;

  const incomes = useMemo(() => [...data.incomeSources].sort(byOrder), [data.incomeSources]);
  const groups = useMemo(() => [...data.groups].sort(byOrder), [data.groups]);
  const catsByGroup = useMemo(() => {
    const map = new Map<string, Category[]>();
    for (const g of groups) map.set(g.id, data.categories.filter((c) => c.groupId === g.id).sort(byOrder));
    return map;
  }, [data.categories, groups]);

  // Editable rows in display order, used for keyboard navigation.
  const rowOrder = useMemo(() => {
    const ids = incomes.map((s) => s.id);
    for (const g of groups) if (!collapsedGroups[g.id]) ids.push(...catsByGroup.get(g.id)!.map((c) => c.id));
    return ids;
  }, [incomes, groups, catsByGroup, collapsedGroups]);

  const lastMonth = months[months.length - 1];

  // Keep the selection valid when rows or months change.
  useEffect(() => {
    if (sel && (!rowOrder.includes(sel.rowId) || !months.includes(sel.month))) setSel(null);
  }, [rowOrder, months, sel]);

  useEffect(() => {
    if (!sel) return;
    gridRef.current
      ?.querySelector(`[data-cell="${sel.rowId}|${sel.month}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [sel]);

  const move = (dRow: number, dCol: number) => {
    if (!rowOrder.length) return;
    if (!sel) return setSel({ rowId: rowOrder[0], month: months[0] });
    const r = Math.max(0, Math.min(rowOrder.length - 1, rowOrder.indexOf(sel.rowId) + dRow));
    const c = Math.max(0, Math.min(months.length - 1, months.indexOf(sel.month) + dCol));
    setSel({ rowId: rowOrder[r], month: months[c] });
  };

  const commitEdit = (then?: [number, number]) => {
    const current = editingRef.current;
    if (!current) return;
    const { rowId, month, draft } = current;
    setEditing(null);
    if (current.adding) {
      const v = parseMoney(draft);
      if (v !== null && v !== 0) {
        const total = fullValue(data, month, rowId) + v;
        store.setCell(month, rowId, total);
        const verb = v < 0 ? 'Took off' : 'Added';
        showToast(
          `${verb} ${formatMoney(Math.abs(v), currency)}. ${rowNameOf(rowId)} is now ${formatMoney(total, currency)} for ${formatMonth(month, 'long')}.`,
        );
      }
    } else if (draft.trim() === '') {
      if (hasOverride(data, month, rowId)) store.setCell(month, rowId, null);
    } else {
      const v = parseMoney(draft);
      // Re-entering the same amount still counts: for an estimate it confirms the month.
      const unchanged = v === fullValue(data, month, rowId) && (!isEstimate(data, rowId) || isConfirmed(data, month, rowId));
      if (v !== null && !unchanged) store.setCell(month, rowId, v);
    }
    gridRef.current?.focus();
    if (then) move(...then);
  };

  const clearCell = (rowId: string, month: Month) => {
    // Clearing a typed value falls back to the recurring amount; clearing a recurring one sets it to 0.
    if (hasOverride(data, month, rowId)) store.setCell(month, rowId, null);
    else if (fullValue(data, month, rowId) !== 0) store.setCell(month, rowId, 0);
  };

  const onGridKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (editing || e.target !== gridRef.current) return;
    const k = e.key;
    const arrows: Record<string, [number, number]> = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
    };
    if (arrows[k]) {
      e.preventDefault();
      move(...arrows[k]);
    } else if (k === 'Tab' && sel) {
      e.preventDefault();
      move(0, e.shiftKey ? -1 : 1);
    } else if (!sel) {
      return;
    } else if (k === 'F2' && e.shiftKey) {
      // Shift+F2 adds or edits a note, as in Excel.
      e.preventDefault();
      setNoteFor(sel);
    } else if (k === 'Enter' || k === 'F2') {
      e.preventDefault();
      setEditing({ ...sel, draft: penceToInput(fullValue(data, sel.month, sel.rowId)) });
    } else if (k === 'Backspace' || k === 'Delete') {
      e.preventDefault();
      clearCell(sel.rowId, sel.month);
    } else if (k === 'Escape') {
      setSel(null);
    } else if (k === '+' && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      setEditing({ ...sel, draft: '', adding: true });
    } else if (/^[0-9.\-]$/.test(k) && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      setEditing({ ...sel, draft: k });
    }
  };

  // Only handle copy/paste aimed at the grid itself, not text boxes inside it (renames, dialogs).
  const onCopy = (e: ClipboardEvent) => {
    if (editing || !sel || e.target !== gridRef.current) return;
    e.preventDefault();
    e.clipboardData.setData('text/plain', penceToInput(fullValue(data, sel.month, sel.rowId)));
  };

  const onPaste = (e: ClipboardEvent) => {
    if (editing || !sel || e.target !== gridRef.current) return;
    const v = parseMoney(e.clipboardData.getData('text/plain'));
    e.preventDefault();
    if (v === null) return showToast('The clipboard doesn’t contain an amount.');
    store.setCell(sel.month, sel.rowId, v);
  };

  const cellMenu = (e: MouseEvent, rowId: string, month: Month) => {
    e.preventDefault();
    setSel({ rowId, month });
    const recurring = recurringValue(data, month, rowId);
    const full = fullValue(data, month, rowId);
    const estimateItems: MenuItem[] =
      isEstimate(data, rowId) && month <= today
        ? isConfirmed(data, month, rowId)
          ? [{ label: 'Mark as not confirmed', onSelect: () => store.unconfirmCell(month, rowId) }]
          : [
              { label: `Confirm as ${formatMoney(full, currency)}`, onSelect: () => store.confirmCell(month, rowId) },
              {
                label: 'Confirm a different amount…',
                onSelect: () => setEditing({ rowId, month, draft: penceToInput(full) }),
              },
            ]
        : [];
    const note = data.notes[assignmentKey(month, rowId)];
    const noteItems: MenuItem[] = note
      ? [
          { label: 'Edit note…', onSelect: () => setNoteFor({ rowId, month }) },
          { label: 'Remove note', onSelect: () => store.setNote(month, rowId, '') },
        ]
      : [{ label: 'Add note…', onSelect: () => setNoteFor({ rowId, month }) }];
    const items: MenuItem[] = [
      {
        label: `Add to ${formatMoney(full, currency)}…`,
        onSelect: () => setEditing({ rowId, month, draft: '', adding: true }),
      },
      { ...noteItems[0], separatorBefore: true },
      ...noteItems.slice(1),
      ...estimateItems.map((item, i) => (i === 0 ? { ...item, separatorBefore: true } : item)),
      {
        label: `Reset to recurring (${formatMoney(recurring, currency)})`,
        disabled: !hasOverride(data, month, rowId),
        separatorBefore: true,
        onSelect: () => store.setCell(month, rowId, null),
      },
      {
        label: `Repeat monthly from ${formatMonth(month)}`,
        onSelect: () => {
          store.makeRecurring(month, rowId);
          showToast(`Now repeats every month from ${formatMonth(month, 'long')}.`);
        },
      },
      {
        label: `Copy to months through ${formatMonth(lastMonth)}`,
        disabled: month === lastMonth,
        onSelect: () => store.fillRight(month, rowId, lastMonth),
      },
      { label: 'Set to 0', onSelect: () => store.setCell(month, rowId, 0) },
      { label: 'Edit recurring items', separatorBefore: true, onSelect: () => (location.hash = '#/recurring') },
    ];
    menu.open(e.clientX, e.clientY, items);
  };

  const deleted = (name: string) => showToast(`Deleted ${name}. Press ⌘Z to undo.`);

  const rowMenu = (e: MouseEvent, items: MenuItem[]) => {
    e.preventDefault();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    menu.open(e.type === 'contextmenu' ? e.clientX : r.left, e.type === 'contextmenu' ? e.clientY : r.bottom + 4, items);
  };

  const categoryItems = (c: Category): MenuItem[] => [
    { label: 'Rename', onSelect: () => setRenaming(c.id) },
    { label: 'Move up', onSelect: () => store.moveCategory(c.id, -1) },
    { label: 'Move down', onSelect: () => store.moveCategory(c.id, 1) },
    c.kind === 'expense'
      ? { label: 'Treat as savings (builds a balance)', onSelect: () => store.updateCategory(c.id, { kind: 'saving' }) }
      : { label: 'Treat as spending', onSelect: () => store.updateCategory(c.id, { kind: 'expense' }) },
    ...(c.kind === 'expense'
      ? [
          c.estimate
            ? { label: 'Stop treating as an estimate', onSelect: () => store.updateCategory(c.id, { estimate: false }) }
            : {
                label: 'Amounts are estimates (confirm each month)',
                onSelect: () => {
                  store.updateCategory(c.id, { estimate: true });
                  showToast(`${c.name} amounts are now estimates. Type the actual bill into a month to confirm it.`);
                },
              },
          {
            label: c.splitShare !== undefined ? `Change split (you pay ${c.splitShare}%)…` : 'Split with partner…',
            onSelect: () => setSplitting(c),
          },
        ]
      : []),
    {
      label: c.isa ? `ISA settings (${ISA_TYPE_LABELS[c.isa.type].toLowerCase()})…` : 'Counts towards ISA allowance…',
      onSelect: () => setIsaFor(c),
    },
    ...groups
      .filter((g) => g.id !== c.groupId)
      .map((g, i) => ({
        label: `Move to ${g.name}`,
        separatorBefore: i === 0,
        onSelect: () => store.updateCategory(c.id, { groupId: g.id }),
      })),
    {
      label: 'Delete category',
      danger: true,
      separatorBefore: true,
      onSelect: () => {
        store.removeCategory(c.id);
        deleted(c.name);
      },
    },
  ];

  const groupItems = (g: Group): MenuItem[] => [
    { label: 'Rename', onSelect: () => setRenaming(g.id) },
    { label: 'Add category', onSelect: () => setAdding(g.id) },
    { label: 'Move up', onSelect: () => store.moveGroup(g.id, -1) },
    { label: 'Move down', onSelect: () => store.moveGroup(g.id, 1) },
    {
      label: 'Delete group and its categories',
      danger: true,
      separatorBefore: true,
      onSelect: () => {
        store.removeGroup(g.id);
        deleted(g.name);
      },
    },
  ];

  const incomeItems = (id: string, name: string): MenuItem[] => [
    { label: 'Rename', onSelect: () => setRenaming(id) },
    { label: 'Move up', onSelect: () => store.moveIncome(id, -1) },
    { label: 'Move down', onSelect: () => store.moveIncome(id, 1) },
    {
      label: 'Delete income',
      danger: true,
      separatorBefore: true,
      onSelect: () => {
        store.removeIncome(id);
        deleted(name);
      },
    },
  ];

  const closeSplit = useCallback(() => {
    setSplitting(null);
    gridRef.current?.focus();
  }, []);

  const closeNote = useCallback(() => {
    setNoteFor(null);
    gridRef.current?.focus();
  }, []);

  const rowNameOf = (rowId: string) =>
    data.categories.find((c) => c.id === rowId)?.name ?? data.incomeSources.find((s) => s.id === rowId)?.name ?? '';

  const closeIsa = useCallback(() => {
    setIsaFor(null);
    gridRef.current?.focus();
  }, []);

  const splitShareOf = (rowId: string) => data.categories.find((c) => c.id === rowId)?.splitShare;

  const valueCells = (rowId: string) => {
    const values: Pence[] = [];
    const cells = months.map((m) => {
      const v = cellValue(data, m, rowId);
      const full = fullValue(data, m, rowId);
      values.push(v);
      const isSel = sel?.rowId === rowId && sel.month === m;
      const isEditing = editing?.rowId === rowId && editing.month === m;
      const typed = hasOverride(data, m, rowId);
      const estimated = isEstimate(data, rowId) && full !== 0;
      const confirmed = estimated && isConfirmed(data, m, rowId);
      const due = estimated && !confirmed && m < today;
      const share = splitShareOf(rowId);
      const note = data.notes[assignmentKey(m, rowId)];
      const notes = [
        note && `Note: ${note}`,
        share !== undefined && `Your ${share}% of ${formatMoney(full, currency)}`,
        confirmed && 'Confirmed',
        estimated && !confirmed && (m <= today ? 'Estimate. Type the actual bill to confirm it' : 'Estimate'),
        typed && !confirmed && `Typed amount. Recurring: ${formatMoney(recurringValue(data, m, rowId), currency)}`,
      ].filter(Boolean);
      const cls = [
        'cell',
        typed && 'is-typed',
        estimated && !confirmed && 'is-estimate',
        confirmed && 'is-confirmed',
        due && 'is-due',
        note && 'has-note',
        isSel && 'is-selected',
        m === today && 'is-today',
      ]
        .filter(Boolean)
        .join(' ');
      return (
        <td
          key={m}
          data-cell={`${rowId}|${m}`}
          className={cls}
          onMouseDown={(e) => {
            if (e.button !== 0 || isEditing) return;
            if (editing) commitEdit();
            setSel({ rowId, month: m });
          }}
          onDoubleClick={() => setEditing({ rowId, month: m, draft: penceToInput(full) })}
          onContextMenu={(e) => cellMenu(e, rowId, m)}
          title={notes.length ? notes.join('. ') + '.' : undefined}
        >
          {isEditing ? (
            <input
              className={editing.adding ? 'cell-input is-adding' : 'cell-input'}
              autoFocus
              inputMode="decimal"
              placeholder={editing.adding ? '+ amount' : undefined}
              aria-label={
                editing.adding
                  ? `Amount to add to ${formatMoney(full, currency)}`
                  : share !== undefined
                    ? 'Full bill amount'
                    : 'Amount'
              }
              value={editing.draft}
              onChange={(e) => setEditing({ ...editing, draft: e.target.value })}
              onBlur={() => commitEdit()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitEdit([e.shiftKey ? -1 : 1, 0]);
                } else if (e.key === 'Tab') {
                  e.preventDefault();
                  commitEdit([0, e.shiftKey ? -1 : 1]);
                } else if (e.key === 'Escape') {
                  setEditing(null);
                  gridRef.current?.focus();
                }
              }}
            />
          ) : v === 0 ? (
            <span className="zero">–</span>
          ) : (
            formatAmount(v)
          )}
        </td>
      );
    });
    return { cells, values };
  };

  const rowHeader = (
    id: string,
    name: string,
    items: MenuItem[],
    rename: (n: string) => void,
    extra?: ReactNode,
  ) => (
    <th scope="row" className="row-head" onContextMenu={(e) => rowMenu(e, items)}>
      <div className="row-head-inner">
        <InlineText
          className="row-name"
          label="Name"
          value={name}
          editing={renaming === id}
          onEditingChange={(on) => setRenaming(on ? id : null)}
          onCommit={rename}
        />
        {extra}
        <button className="row-more" aria-label={`Options for ${name}`} onClick={(e) => rowMenu(e, items)}>
          ⋯
        </button>
      </div>
    </th>
  );

  const addRow = (key: string, placeholder: string, buttonLabel: string, onAdd: (name: string) => void, cls = '') => (
    <tr className={`add-row ${cls}`} data-tour={key === 'income' || key === 'group' ? `add-${key}` : undefined}>
      <th scope="row" className="row-head">
        {adding === key ? (
          <AddInput
            placeholder={placeholder}
            onDone={(name) => {
              if (name) onAdd(name);
              setAdding(null);
            }}
          />
        ) : (
          <button className="add-btn" onClick={() => setAdding(key)}>
            + {buttonLabel}
          </button>
        )}
      </th>
      <td colSpan={months.length + (summary === 'none' ? 0 : 1)} />
    </tr>
  );

  const incomeTotals = months.map((m) => monthIncome(data, m));

  return (
    <div
      ref={gridRef}
      className="grid-scroll"
      tabIndex={0}
      role="grid"
      aria-label="Budget"
      onKeyDown={onGridKeyDown}
      onCopy={onCopy}
      onPaste={onPaste}
    >
      <table className={months.length <= 2 ? 'grid grid-compact' : 'grid'}>
        <colgroup>
          <col className="col-head" />
          {months.map((m) => (
            <col key={m} className="col-month" />
          ))}
          {summary !== 'none' && <col className="col-total" />}
        </colgroup>
        <thead>
          <tr data-tour="months">
            <th className="corner">{currency === 'GBP' ? 'Amounts in £' : `Amounts in ${currency}`}</th>
            {months.map((m) => (
              <th key={m} scope="col" className={`month-head${m === today ? ' is-today' : ''}`}>
                {formatMonth(m)}
              </th>
            ))}
            {summary !== 'none' && (
              <th scope="col" className="month-head total-head">
                {summary === 'total' ? 'Total' : 'Change'}
              </th>
            )}
          </tr>
        </thead>

        <tbody>
          <tr className="section-row">
            <th scope="row" className="row-head">
              Income
            </th>
            {incomeTotals.map((v, i) => (
              <td key={months[i]} className="cell">
                {formatAmount(v)}
              </td>
            ))}
            <SummaryCell summary={summary} values={incomeTotals} />
          </tr>
          {incomes.map((s) => {
            const { cells, values } = valueCells(s.id);
            return (
              <tr key={s.id} className="item-row">
                {rowHeader(s.id, s.name, incomeItems(s.id, s.name), (n) => store.renameIncome(s.id, n))}
                {cells}
                <SummaryCell summary={summary} values={values} />
              </tr>
            );
          })}
          {addRow('income', 'e.g. Salary', 'Add income', (n) => store.addIncome(n))}
        </tbody>

        {groups.map((g) => {
          const cats = catsByGroup.get(g.id)!;
          const collapsed = !!collapsedGroups[g.id];
          const totals = months.map((m) => groupTotal(data, g.id, m));
          return (
            <tbody key={g.id}>
              <tr className="section-row group-row">
                <th scope="row" className="row-head" onContextMenu={(e) => rowMenu(e, groupItems(g))}>
                  <div className="row-head-inner">
                    <button
                      className="twisty"
                      aria-expanded={!collapsed}
                      aria-label={collapsed ? `Show ${g.name}` : `Hide ${g.name}`}
                      onClick={() => toggleGroup(g.id)}
                    >
                      {collapsed ? '▸' : '▾'}
                    </button>
                    <InlineText
                      className="row-name"
                      label="Group name"
                      value={g.name}
                      editing={renaming === g.id}
                      onEditingChange={(on) => setRenaming(on ? g.id : null)}
                      onCommit={(n) => store.renameGroup(g.id, n)}
                    />
                    <button className="row-more" aria-label={`Options for ${g.name}`} onClick={(e) => rowMenu(e, groupItems(g))}>
                      ⋯
                    </button>
                  </div>
                </th>
                {totals.map((v, i) => (
                  <td key={months[i]} className="cell">
                    {v === 0 ? <span className="zero">–</span> : formatAmount(v)}
                  </td>
                ))}
                <SummaryCell summary={summary} values={totals} />
              </tr>
              {!collapsed &&
                cats.map((c) => {
                  const { cells, values } = valueCells(c.id);
                  return (
                    <tr key={c.id} className="item-row">
                      {rowHeader(
                        c.id,
                        c.name,
                        categoryItems(c),
                        (n) => store.updateCategory(c.id, { name: n }),
                        <>
                          {c.kind === 'saving' && (
                            <span className="saving-tag" title="Savings: money assigned here builds up a balance">
                              savings
                            </span>
                          )}
                          {c.estimate && (
                            <span className="row-tag" title="Amounts are estimates until you confirm each month">
                              estimate
                            </span>
                          )}
                          {c.splitShare !== undefined && (
                            <span className="row-tag" title={`Split bill: enter the full amount, the budget counts your ${c.splitShare}%`}>
                              you pay {c.splitShare}%
                            </span>
                          )}
                          {c.isa && (
                            <span className="row-tag" title="Counts towards your ISA allowance">
                              {ISA_TAGS[c.isa.type]}
                            </span>
                          )}
                        </>,
                      )}
                      {cells}
                      <SummaryCell summary={summary} values={values} />
                    </tr>
                  );
                })}
              {!collapsed &&
                addRow(g.id, 'Category name', 'Add category', (n) => {
                  const kind = cats.length > 0 && cats.every((c) => c.kind === 'saving') ? 'saving' : 'expense';
                  store.addCategory(g.id, n, kind);
                })}
            </tbody>
          );
        })}

        <tbody>{addRow('group', 'e.g. Bills', 'Add group', (n) => store.addGroup(n), 'add-group-row')}</tbody>

        <tfoot>
          <LeftToAssignRow months={months} summary={summary} />
        </tfoot>
      </table>
      {menu.element}
      {splitting && <SplitDialog category={splitting} onClose={closeSplit} />}
      {isaFor && <IsaDialog category={isaFor} onClose={closeIsa} />}
      {noteFor && (
        <NoteEditor
          anchor={gridRef.current?.querySelector<HTMLElement>(`[data-cell="${noteFor.rowId}|${noteFor.month}"]`) ?? null}
          month={noteFor.month}
          targetId={noteFor.rowId}
          rowName={rowNameOf(noteFor.rowId)}
          existing={data.notes[assignmentKey(noteFor.month, noteFor.rowId)]}
          onClose={closeNote}
        />
      )}
    </div>
  );
}

function LeftToAssignRow({ months, summary }: { months: Month[]; summary: GridSummary }) {
  const data = useData();
  const values = months.map((m) => leftToAssign(data, m));
  const describe = (v: Pence) =>
    v === 0
      ? 'Every pound is assigned'
      : v > 0
        ? `${formatMoney(v, data.settings.currency)} still to assign`
        : `Over-assigned by ${formatMoney(-v, data.settings.currency)}`;
  return (
    <tr className="left-row" data-tour="left">
      <th scope="row" className="row-head">
        Left to assign
      </th>
      {values.map((v, i) => (
        <td key={months[i]} className={`cell is-${assignState(v)}`} title={describe(v)}>
          {v === 0 ? '0' : formatAmount(v)}
        </td>
      ))}
      {summary === 'change' ? <SummaryCell summary="change" values={values} /> : summary === 'total' && <td className="cell total" />}
    </tr>
  );
}

function AddInput({ placeholder, onDone }: { placeholder: string; onDone: (name: string) => void }) {
  const [value, setValue] = useState('');
  const done = useRef(false);
  const finish = (name: string) => {
    if (done.current) return;
    done.current = true;
    onDone(name);
  };
  return (
    <input
      className="field inline-field"
      autoFocus
      aria-label={placeholder}
      placeholder={placeholder}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => finish(value.trim())}
      onKeyDown={(e) => {
        if (e.key === 'Enter') finish(value.trim());
        if (e.key === 'Escape') finish('');
      }}
    />
  );
}

