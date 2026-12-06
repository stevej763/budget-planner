import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useAppStore } from '../store/useAppStore';
import { useData } from '../store/useBudgetStore';

interface Step {
  /** `data-tour` value to highlight; omitted for a centred step. */
  target?: string;
  title: string;
  body: string;
}

const STEPS: Step[] = [
  {
    title: 'Welcome to your budget planner',
    body: 'It works on one idea: give every pound of income a job. Here’s a quick look at where everything goes. It takes about a minute.',
  },
  {
    target: 'add-income',
    title: 'Start with your income',
    body: 'Add each place your money comes from, like your salary or a side job. Click here, type a name and press Enter.',
  },
  {
    target: 'add-group',
    title: 'Group your spending',
    body: 'Create groups such as Bills, Everyday and Savings, then add categories inside each, like Rent or Groceries. The ⋯ button on any row lets you rename or reorder it, mark it as savings, treat it as an estimate to confirm later, or split it with a partner.',
  },
  {
    target: 'months',
    title: 'Fill in each month',
    body: 'Each column is a month. Click a cell, type an amount and press Enter; the arrow keys move around. Amounts you type show in blue. Right-click a cell to repeat it every month or add a note about it.',
  },
  {
    target: 'left',
    title: 'Bring this to zero',
    body: 'Left to assign is your income minus everything you’ve given a job. Amber means money is still waiting for a job, and red means you’ve planned more than you earn. Aim for 0 each month.',
  },
  {
    target: 'nav-recurring',
    title: 'Set regular amounts once',
    body: 'Add rent and other regular bills here and they fill every month for you. Weekly and yearly items work too.',
  },
  {
    target: 'nav-salary',
    title: 'Work out your take-home pay',
    body: 'Enter your yearly salary before tax and this works out income tax, National Insurance, student loan and pension, then puts your take-home pay into the budget each month.',
  },
  {
    target: 'nav-goals',
    title: 'Save towards goals',
    body: 'Once a category is marked as savings, set a target and a date here. You’ll see whether you’re on track, how much more to put aside each month, and how much of your ISA allowance you’ve used.',
  },
  {
    target: 'nav-summary',
    title: 'See the big picture',
    body: 'Totals for the year ahead, where each month’s money goes, and how your savings grow over the next two years.',
  },
  {
    target: 'nav-settings',
    title: 'Your work saves itself',
    body: 'Everything is saved to a database on this computer as you go. The cog opens Settings, where you can download a backup. Press ? to see this tour again.',
  },
];

const PAD = 6;
const GAP = 12;
const CARD_W = 340;

interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

function findTarget(step: Step): HTMLElement | null {
  return step.target ? document.querySelector<HTMLElement>(`[data-tour="${step.target}"]`) : null;
}

export function Tour() {
  const endTour = useAppStore((s) => s.endTour);
  const hasIncome = useData().incomeSources.length > 0;
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const [cardPos, setCardPos] = useState<{ top: number; left: number } | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const step = STEPS[index];
  const last = index === STEPS.length - 1;

  const measure = useCallback(() => {
    const el = findTarget(step);
    const card = cardRef.current;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cw = Math.min(CARD_W, vw - 32);
    const ch = card?.offsetHeight ?? 200;

    if (!el) {
      setRect(null);
      setCardPos({ top: Math.max(16, (vh - ch) / 2), left: (vw - cw) / 2 });
      return;
    }
    // Clip to the viewport so a wide grid row doesn't spill off-screen.
    const r = el.getBoundingClientRect();
    const left = Math.max(8, r.left - PAD);
    const top = Math.max(8, r.top - PAD);
    const right = Math.min(vw - 8, r.right + PAD);
    const bottom = Math.min(vh - 8, r.bottom + PAD);
    setRect({ top, left, width: right - left, height: bottom - top });

    const below = bottom + GAP;
    const above = top - GAP - ch;
    const cardTop = below + ch <= vh - 8 ? below : above >= 8 ? above : Math.max(8, vh - ch - 8);
    const cardLeft = Math.min(Math.max(16, left), vw - cw - 16);
    setCardPos({ top: cardTop, left: cardLeft });
  }, [step]);

  // Bring the target into view, then position around it.
  useLayoutEffect(() => {
    findTarget(step)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    measure();
    cardRef.current?.querySelector<HTMLButtonElement>('.btn-primary')?.focus();
  }, [step, measure]);

  useEffect(() => {
    let frame = 0;
    const onChange = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    window.addEventListener('resize', onChange);
    window.addEventListener('scroll', onChange, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', onChange);
      window.removeEventListener('scroll', onChange, true);
    };
  }, [measure]);

  const next = () => (last ? endTour() : setIndex((i) => i + 1));
  const back = () => setIndex((i) => Math.max(0, i - 1));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab') {
        // Keep focus inside the tour card.
        const buttons = [...(cardRef.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
        const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
        buttons[(i + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus();
      } else if (e.key === 'Escape') endTour();
      else if (e.key === 'ArrowRight') next();
      else if (e.key === 'ArrowLeft') back();
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  const addIncome = () => {
    endTour();
    useAppStore.setState({ pendingAdd: 'income' });
  };

  return (
    <div className="tour" role="dialog" aria-modal="true" aria-labelledby="tour-title" aria-describedby="tour-body">
      {/* Blocks clicks on the page while the tour is open. */}
      <div className="tour-blocker" />
      <div
        className={`tour-spotlight${rect ? '' : ' is-hidden'}`}
        style={rect ?? { top: window.innerHeight / 2, left: window.innerWidth / 2, width: 0, height: 0 }}
      />
      <div
        ref={cardRef}
        className="tour-card"
        style={{ ...(cardPos ?? { top: -9999, left: -9999 }), width: Math.min(CARD_W, window.innerWidth - 32) }}
      >
        <div className="tour-progress">
          {index + 1} of {STEPS.length}
        </div>
        <h2 id="tour-title">{step.title}</h2>
        <p id="tour-body">{step.body}</p>
        <div className="tour-actions">
          {!last && (
            <button className="btn btn-quiet" onClick={endTour}>
              Skip tour
            </button>
          )}
          <span className="tour-spacer" />
          {index > 0 && (
            <button className="btn" onClick={back}>
              Back
            </button>
          )}
          {last && !hasIncome ? (
            <>
              <button className="btn" onClick={endTour}>
                Close
              </button>
              <button className="btn btn-primary" onClick={addIncome}>
                Add my income
              </button>
            </>
          ) : (
            <button className="btn btn-primary" onClick={next}>
              {index === 0 ? 'Show me around' : last ? 'Finish' : 'Next'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
