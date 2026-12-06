import { useId, useState } from 'react';
import { MonthSelect, MoneyInput } from '../components/ui';
import { defaultEndMonth } from '../model/calc';
import { formatMoney, parseMoney } from '../model/money';
import { currentMonth, formatMonth, type Month } from '../model/months';
import { annualPayslip, describeTaxCode, monthlyPayslip, parseTaxCode, ratesFor, type Payslip } from '../model/paye';
import type { BudgetData, RecurringRule, SalaryDetails } from '../model/types';
import { useBudgetStore, useData } from '../store/useBudgetStore';

const DEFAULT_SALARY: SalaryDetails = {
  grossAnnual: 0,
  pensionPercent: 5,
  employerPensionPercent: 3,
  studentLoanPlan2: false,
};

function PercentInput({ value, onChange, label }: { value: number; onChange: (v: number) => void; label: string }) {
  return (
    <span className="percent-field">
      <input
        className="field num"
        type="number"
        min={0}
        max={100}
        step={0.5}
        aria-label={label}
        value={value}
        onChange={(e) => onChange(Math.min(100, Math.max(0, Number(e.target.value) || 0)))}
      />
      %
    </span>
  );
}

/** Tax code box: saves only codes it can read, and says what the code means. */
function TaxCodeInput({ value, onChange, currency }: { value: string | undefined; onChange: (v: string | undefined) => void; currency: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const hintId = useId();
  const text = draft ?? value ?? '';
  let error: string | null = null;
  let meaning = '';
  try {
    meaning = describeTaxCode(parseTaxCode(text), currency, formatMoney);
  } catch (err) {
    error = (err as Error).message;
  }
  return (
    <label className="label">
      Tax code
      <input
        className="field tax-code"
        placeholder="1257L"
        autoCapitalize="characters"
        spellCheck={false}
        aria-invalid={!!error}
        aria-describedby={hintId}
        value={text}
        onChange={(e) => {
          const next = e.target.value;
          setDraft(next);
          try {
            parseTaxCode(next);
            const normalised = next.toUpperCase().replace(/\s+/g, '');
            onChange(normalised || undefined);
          } catch {
            // Keep showing the draft and its error; the last valid code stays saved.
          }
        }}
        onBlur={() => !error && setDraft(null)}
      />
      <span id={hintId} className={error ? 'hint is-over' : 'hint'}>
        {error ?? (text ? meaning : 'On your payslip or in the HMRC app. Leave blank for the standard 1257L.')}
      </span>
    </label>
  );
}

/** The salary inputs shared by the add form and each saved salary. */
function SalaryFields({
  salary,
  onChange,
  currency,
}: {
  salary: SalaryDetails;
  onChange: (patch: Partial<SalaryDetails>) => void;
  currency: string;
}) {
  return (
    <>
      <TaxCodeInput value={salary.taxCode} currency={currency} onChange={(taxCode) => onChange({ taxCode })} />
      <label className="label">
        Your pension
        <PercentInput label="Your pension contribution" value={salary.pensionPercent} onChange={(pensionPercent) => onChange({ pensionPercent })} />
        <span className="hint">Salary sacrifice, taken before tax and NI</span>
      </label>
      <label className="label">
        Employer pension
        <PercentInput
          label="Employer pension contribution"
          value={salary.employerPensionPercent}
          onChange={(employerPensionPercent) => onChange({ employerPensionPercent })}
        />
        <span className="hint">Paid on top. It doesn’t change take-home pay</span>
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={salary.studentLoanPlan2}
          onChange={(e) => onChange({ studentLoanPlan2: e.target.checked })}
        />
        <span>
          Plan 2 student loan
          <span className="hint">England or Wales, started Sept 2012 to July 2023</span>
        </span>
      </label>
    </>
  );
}

function PayslipTable({ annual, monthly, currency, plan2 }: { annual: Payslip; monthly: Payslip; currency: string; plan2: boolean }) {
  const money = (p: number) => formatMoney(p, currency, true);
  const rows: [string, keyof Payslip, string?][] = [
    ['Gross pay', 'gross'],
    ['Pension (salary sacrifice)', 'pension', '−'],
    ['Income tax', 'incomeTax', '−'],
    ['National Insurance', 'nationalInsurance', '−'],
    ...(plan2 ? ([['Student loan (Plan 2)', 'studentLoan', '−']] as [string, keyof Payslip, string][]) : []),
  ];
  return (
    <table className="payslip">
      <thead>
        <tr>
          <th />
          <th className="right">Per month</th>
          <th className="right">Per year</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([label, key, sign]) => (
          <tr key={key}>
            <th scope="row">{label}</th>
            <td className="right num">
              {sign && monthly[key] > 0 ? '−' : ''}
              {money(monthly[key])}
            </td>
            <td className="right num">
              {sign && annual[key] > 0 ? '−' : ''}
              {money(annual[key])}
            </td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row">Take-home pay</th>
          <td className="right num">{money(monthly.takeHome)}</td>
          <td className="right num">{money(annual.takeHome)}</td>
        </tr>
      </tfoot>
    </table>
  );
}

function Breakdown({ salary, month, currency }: { salary: SalaryDetails; month: Month; currency: string }) {
  const { rates, assumed } = ratesFor(month);
  const annual = annualPayslip(salary, rates);
  const monthly = monthlyPayslip(annual);
  const intoPension = monthly.pension + monthly.employerPension;
  return (
    <div className="breakdown">
      <PayslipTable annual={annual} monthly={monthly} currency={currency} plan2={salary.studentLoanPlan2} />
      {intoPension > 0 && (
        <p className="muted small">
          With your employer’s {formatMoney(monthly.employerPension, currency, true)}, {formatMoney(intoPension, currency, true)}{' '}
          goes into your pension each month.
        </p>
      )}
      <p className="faint small">
        {rates.label} tax year rates for England, Wales and Northern Ireland
        {assumed ? ' (the latest known rates, assumed to carry on)' : ''}.{' '}
        {salary.taxCode
          ? `Tax code ${salary.taxCode}: ${describeTaxCode(parseTaxCode(salary.taxCode), currency, formatMoney).toLowerCase()}.`
          : `Standard personal allowance of ${formatMoney(annual.personalAllowance, currency)}.`}
      </p>
    </div>
  );
}

function SavedSalary({ data, rule }: { data: BudgetData; rule: RecurringRule & { salary: SalaryDetails } }) {
  const { updateRule, removeRule } = useBudgetStore();
  const currency = data.settings.currency;
  const name = data.incomeSources.find((s) => s.id === rule.targetId)?.name ?? 'Salary';
  const today = currentMonth();
  const shownMonth = today < rule.startMonth ? rule.startMonth : today;
  const patch = (p: Partial<SalaryDetails>) => updateRule(rule.id, { salary: { ...rule.salary, ...p } });

  return (
    <section className="panel salary" aria-label={name}>
      <div className="salary-form">
        <h2>{name}</h2>
        <label className="label">
          Salary before tax, per year
          <MoneyInput label="Gross yearly salary" value={rule.salary.grossAnnual} onCommit={(v) => patch({ grossAnnual: v ?? 0 })} />
        </label>
        <SalaryFields salary={rule.salary} onChange={patch} currency={currency} />
        <div className="salary-dates">
          <div className="label">
            Paid from
            <MonthSelect label="Paid from" value={rule.startMonth} onChange={(startMonth) => updateRule(rule.id, { startMonth })} />
          </div>
          <div className="label">
            Until
            {rule.endMonth ? (
              <span style={{ display: 'inline-flex', gap: 4 }}>
                <MonthSelect label="Until" value={rule.endMonth} onChange={(endMonth) => updateRule(rule.id, { endMonth })} />
                <button className="btn btn-quiet btn-icon" aria-label="Remove end month" onClick={() => updateRule(rule.id, { endMonth: undefined })}>
                  ×
                </button>
              </span>
            ) : (
              <button className="btn btn-quiet" style={{ justifySelf: 'start' }} onClick={() => updateRule(rule.id, { endMonth: defaultEndMonth(rule.startMonth) })}>
                No end date
              </button>
            )}
          </div>
        </div>
        <button className="btn btn-quiet btn-danger" style={{ justifySelf: 'start' }} onClick={() => removeRule(rule.id)}>
          Remove salary
        </button>
      </div>
      <div>
        <h3 className="breakdown-title">Payslip for {formatMonth(shownMonth, 'long')}</h3>
        <Breakdown salary={rule.salary} month={shownMonth} currency={currency} />
      </div>
    </section>
  );
}

const NEW_INCOME = '__new__';

function AddSalary({ data, onDone }: { data: BudgetData; onDone?: () => void }) {
  const addSalary = useBudgetStore((s) => s.addSalary);
  const currency = data.settings.currency;
  const today = currentMonth() < data.settings.startMonth ? data.settings.startMonth : currentMonth();
  // Default to an income that doesn't have a salary yet, otherwise a new one.
  const salaried = new Set(data.rules.filter((r) => r.frequency === 'paye').map((r) => r.targetId));
  const [incomeId, setIncomeId] = useState(data.incomeSources.find((s) => !salaried.has(s.id))?.id ?? NEW_INCOME);
  const [newName, setNewName] = useState(salaried.size ? '' : 'Salary');
  const [gross, setGross] = useState('');
  const [salary, setSalary] = useState(DEFAULT_SALARY);
  const [startMonth, setStartMonth] = useState<Month>(today);
  const [replace, setReplace] = useState(true);

  const grossAnnual = parseMoney(gross) ?? 0;
  const validIncome = data.incomeSources.some((s) => s.id === incomeId) ? incomeId : NEW_INCOME;
  const existing = validIncome === NEW_INCOME ? [] : data.rules.filter((r) => r.targetId === validIncome && (!r.endMonth || r.endMonth >= startMonth));
  const canAdd = grossAnnual > 0 && (validIncome !== NEW_INCOME || newName.trim() !== '');

  return (
    <form
      className="panel salary"
      onSubmit={(e) => {
        e.preventDefault();
        if (!canAdd) return;
        addSalary({
          incomeId: validIncome === NEW_INCOME ? null : validIncome,
          newIncomeName: newName.trim(),
          salary: { ...salary, grossAnnual },
          startMonth,
          replaceExisting: existing.length > 0 && replace,
        });
        setGross('');
        setNewName('');
        onDone?.();
      }}
    >
      <div className="salary-form">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2>Add a salary</h2>
          {onDone && (
            <button type="button" className="btn btn-quiet" onClick={onDone}>
              Cancel
            </button>
          )}
        </div>
        <label className="label">
          Paid into
          <select className="field" value={validIncome} onChange={(e) => setIncomeId(e.target.value)}>
            {data.incomeSources.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
            <option value={NEW_INCOME}>New income…</option>
          </select>
        </label>
        {validIncome === NEW_INCOME && (
          <label className="label">
            Name
            <input className="field" placeholder="e.g. Second job" value={newName} onChange={(e) => setNewName(e.target.value)} />
          </label>
        )}
        <label className="label">
          Salary before tax, per year
          <input
            className="field field-money"
            inputMode="decimal"
            placeholder="e.g. 40,000"
            value={gross}
            onChange={(e) => setGross(e.target.value)}
          />
        </label>
        <SalaryFields salary={salary} onChange={(p) => setSalary((s) => ({ ...s, ...p }))} currency={currency} />
        <div className="label">
          Paid from
          <MonthSelect label="Paid from" value={startMonth} onChange={setStartMonth} />
        </div>
        {existing.length > 0 && (
          <label className="check">
            <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
            <span>
              Replace the other recurring amounts for this income
              <span className="hint">Otherwise both would count from {formatMonth(startMonth, 'long')}</span>
            </span>
          </label>
        )}
        <button className="btn btn-primary" type="submit" disabled={!canAdd} style={{ justifySelf: 'start' }}>
          Add salary
        </button>
      </div>
      <div>
        <h3 className="breakdown-title">Preview</h3>
        {grossAnnual > 0 ? (
          <Breakdown salary={{ ...salary, grossAnnual }} month={startMonth} currency={currency} />
        ) : (
          <p className="muted small">Enter your yearly salary to see your take-home pay.</p>
        )}
      </div>
    </form>
  );
}

export function SalaryPage() {
  const data = useData();
  const salaries = data.rules.filter((r): r is RecurringRule & { salary: SalaryDetails } => r.frequency === 'paye' && !!r.salary);
  const [adding, setAdding] = useState(false);

  return (
    <div className="page page-narrow">
      <div className="page-head">
        <div>
          <h1>Salary</h1>
          <p>
            Enter your yearly salary before tax. The budget uses your take-home pay each month, after pension, income
            tax, National Insurance and student loan.
          </p>
        </div>
      </div>
      <div style={{ display: 'grid', gap: 16 }}>
        {salaries.map((r) => (
          <SavedSalary key={r.id} data={data} rule={r} />
        ))}
        {salaries.length === 0 ? (
          <AddSalary data={data} />
        ) : adding ? (
          <AddSalary data={data} onDone={() => setAdding(false)} />
        ) : (
          <div>
            <button className="btn" onClick={() => setAdding(true)}>
              Add another salary
            </button>
          </div>
        )}
      </div>
      <p className="faint small" style={{ marginTop: 16, maxWidth: '72ch' }}>
        Figures are worked out on a yearly basis and split evenly across months, which matches a payslip for a steady
        salary. Bonuses and benefits in kind aren’t included, and Scottish tax codes aren’t supported yet. Type a
        different amount into a month on the Budget page to override it.
      </p>
    </div>
  );
}
