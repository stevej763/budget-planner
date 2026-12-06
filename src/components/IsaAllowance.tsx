import { currentMonth } from '../model/months';
import { ISA_TAGS, isaYear, taxYearRange, type IsaYear } from '../model/isa';
import { formatMoney } from '../model/money';
import { taxYearStart } from '../model/paye';
import { useData } from '../store/useBudgetStore';
import { PillPopover } from './ui';

function YearCard({ y, currency, current }: { y: IsaYear; currency: string; current: boolean }) {
  const money = (p: number) => formatMoney(p, currency);
  const share = Math.min(1, y.total / y.allowance);
  return (
    <article className="panel isa-year">
      <div className="panel-head">
        <h3>
          {y.label}
          {current ? ' (this tax year)' : ''}
        </h3>
        <span className="faint small" style={{ margin: 0 }}>
          {taxYearRange(y.year)}
        </span>
      </div>
      <div className="isa-headline">
        <span className={`big num ${y.overAllowance ? 'is-over' : ''}`}>{money(y.total)}</span>
        <span className="muted">of {money(y.allowance)}</span>
      </div>
      <div
        className={`progress ${y.overAllowance ? 'is-over' : ''}`}
        role="progressbar"
        aria-label={`${y.label} ISA allowance used`}
        aria-valuenow={Math.round(share * 100)}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div style={{ width: `${share * 100}%` }} />
      </div>
      <p className={`isa-status ${y.overAllowance ? 'is-over' : ''}`}>
        {y.overAllowance
          ? `${money(-y.remaining)} over the allowance. Move some of it to a non-ISA account or a later tax year.`
          : y.remaining === 0
            ? 'Allowance fully used.'
            : `${money(y.remaining)} of allowance left.`}
      </p>
      {y.accounts.some((a) => a.category.isa!.type === 'lifetime') && (
        <p className={`isa-status ${y.overLifetime ? 'is-over' : 'muted'}`}>
          Lifetime ISA: {money(y.lifetimeTotal)} of {money(y.lifetimeLimit)}
          {y.overLifetime ? `, ${money(y.lifetimeTotal - y.lifetimeLimit)} over its own limit.` : '.'}
        </p>
      )}
      <table className="alloc-list isa-accounts">
        <tbody>
          {y.accounts.map((a) => (
            <tr key={a.category.id}>
              <td>
                {a.category.name} <span className="row-tag">{ISA_TAGS[a.category.isa!.type]}</span>
              </td>
              <td className="share">
                {a.beforePlan > 0 && <span title="Paid before the plan started">{money(a.beforePlan)} earlier +</span>}
              </td>
              <td>{money(a.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {y.assumed && <p className="faint small">Assumes the allowance stays at {money(y.allowance)}.</p>}
    </article>
  );
}

/** This tax year's and next tax year's ISA allowance, from categories tagged as ISAs. */
export function IsaAllowance() {
  const data = useData();
  const tagged = data.categories.some((c) => c.isa);
  const now = currentMonth() < data.settings.startMonth ? data.settings.startMonth : currentMonth();
  const thisYear = taxYearStart(now);

  return (
    <section aria-labelledby="isa-title">
      <h2 id="isa-title">ISA allowance</h2>
      {!tagged ? (
        <div className="empty">
          <strong>Track your £20,000 ISA allowance</strong>
          On the <a href="#/budget">Budget</a> page, open the ⋯ menu on each category you pay into an ISA from and choose
          “Counts towards ISA allowance”. Your total for each tax year will show here.
        </div>
      ) : (
        <div className="goals">
          {[thisYear, thisYear + 1].map((year) => (
            <YearCard key={year} y={isaYear(data, year)} currency={data.settings.currency} current={year === thisYear} />
          ))}
        </div>
      )}
    </section>
  );
}

/** Budget-page pill when the plan goes over an ISA limit this tax year or next. */
export function IsaWarning() {
  const data = useData();
  if (!data.categories.some((c) => c.isa)) return null;
  const money = (p: number) => formatMoney(p, data.settings.currency);
  const now = currentMonth() < data.settings.startMonth ? data.settings.startMonth : currentMonth();
  const thisYear = taxYearStart(now);
  const problems = [thisYear, thisYear + 1]
    .map((year) => isaYear(data, year))
    .flatMap((y) => [
      y.overAllowance && {
        short: `ISA ${money(-y.remaining)} over`,
        text: `${y.label}: your plan pays ${money(y.total)} into ISAs, ${money(-y.remaining)} over the ${money(y.allowance)} allowance.`,
      },
      y.overLifetime && {
        short: 'Lifetime ISA over limit',
        text: `${y.label}: ${money(y.lifetimeTotal)} into a Lifetime ISA, over its ${money(y.lifetimeLimit)} limit.`,
      },
    ])
    .filter((x): x is { short: string; text: string } => !!x);
  if (!problems.length) return null;
  return (
    <PillPopover
      tone="danger"
      label={problems.length === 1 ? problems[0].short : 'ISA limits exceeded'}
      title="Over your ISA allowance"
    >
      <ul className="popover-list">
        {problems.map((p) => (
          <li key={p.text}>{p.text}</li>
        ))}
      </ul>
      <a href="#/goals">See the breakdown on the Goals page</a>
    </PillPopover>
  );
}
