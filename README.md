# Budget Planner

A spreadsheet-style, zero-based budget planner that runs on your own computer. You give every pound of income a job each month, set up regular bills once, and see where your money and savings are heading.

The budget is stored in a SQLite database file on your machine. Nothing is sent anywhere else.

## Getting started

```sh
npm install
npm run dev     # app on http://localhost:5173, API on 127.0.0.1:5318 (both reload on changes)
```

The first time it opens, a short tour shows where everything goes. You can replay it from **?** in the top bar or from Settings.

Other commands:

```sh
npm start       # build once and serve everything from http://localhost:5318
npm test        # unit tests: budget maths, PAYE, ISA, store, database and API
npm run build   # type-check and build the front end into dist/
```

### Running in Docker

```sh
docker compose up -d --build   # app on http://localhost
```

- **Where it's reachable:** the container publishes port 80 on `127.0.0.1` only.
- **Where data lives:** its database and daily backups are in `~/Documents/BudgetTracker`, separate from the `./data` folder that `npm run dev` uses.
- **Health check:** the compose file checks `/api/health` every 30 seconds.

## What it does

### Budget
- **Layout:** income at the top, then your groups (Bills, Everyday, Savings…) and their categories. Months run across the page.
- **Left to assign:** the bottom row shows it for each month. **0** means every pound has a job, **amber** means money is still unassigned, and **red** means you've planned more than you earn.
- **Views:** **1 month**, **vs last month** (with a Change column), or **6, 12 or 24 months**. ‹ › step through months, and *This month* jumps back.
- **Colours:** grey amounts come from recurring items. **Blue** amounts were typed in by you for that month and override the recurring amount.
- **Row options (⋯):** rename, reorder, move to another group, mark as savings, treat as an estimate, split with a partner, or count towards your ISA allowance.
- **Cell options (right-click):** add to the amount (handy for logging spending as you go, like coffees), add a note, repeat the amount monthly from that month, copy it to later months, reset to the recurring amount, or confirm an estimate.

Keyboard:

| Key | Action |
|---|---|
| Type a number | Set the selected month |
| + | Add to the selected month's amount |
| Enter / Tab | Save and move down / right |
| Esc | Cancel editing |
| Arrow keys | Move around |
| Delete | Clear the cell (back to the recurring amount) |
| Shift+F2 | Add or edit a note |
| ⌘C / ⌘V | Copy and paste an amount |
| ⌘Z / ⇧⌘Z | Undo and redo |

### Estimated and split bills
- **Estimates:** mark a bill like Energy as an estimate. Its amounts show as **~120** until you confirm each month with the real bill.
  - Typing an amount into this month or an earlier month confirms it (✓).
  - Past months still waiting for the real bill are underlined in amber.
  - A **bills to confirm** pill above the grid lists them all.
- **Splits:** split a bill with a partner at any percentage. You always enter the **full** bill, and the budget counts only your share.

### Recurring items
- Set salary, rent and other regular amounts once: monthly, weekly, every few months or yearly, with optional start and end months.
- The add form is at the top. After each item it moves on to the next category that has no recurring amount yet.

### Salary (UK PAYE)
- Enter your gross yearly salary, and it works out take-home pay for the budget. It shows a payslip breakdown per month and per year: pension (salary sacrifice), income tax, National Insurance and Plan 2 student loan.
- **Tax codes:** supports 1257L-style codes, K codes, BR, D0, D1, NT, 0T and emergency (W1/M1/X) codes.
- **Rates:** 2025/26 to 2027/28 for England, Wales and Northern Ireland. Scottish codes aren't supported yet.

### Student loan
- Shows your balance, interest rate, and this academic year's repayments and interest, read from the Student Finance website (Student Loans Company). Each check is kept, so you can see the balance over time.
- **When it's paid off:** projects the balance month by month from the latest figures (interest at the current rate, then your repayment) and shows when it's paid off, or, for Plan 2, when it's written off (30 years after the April you were first due to repay). The monthly repayment comes from a Plan 2 salary on the Salary page, or your average so far this tax year; you can try other amounts. It's a guide: real rates and repayments change each year.
- **Logging in:** enter your Student Finance username, password and secret answer on the page. Only the **username** is saved. The password and secret answer stay in the server's memory and are never written to the database, backups or logs. When the app restarts (a Docker restart or rebuild, a reboot, or `npm run dev` reloading the server), you'll be asked for them again. **Forget password** clears them straight away.
- **Limits:**
  - Student Finance has no public API, so this logs in the way a browser does and reads the page. If they change the site, or add an extra security step such as a texted code, checking will stop working until the app is updated. The page will tell you when that happens.
  - Checks are limited to one a minute, so a mistyped password can't lock your account.
  - It's adapted from [uk-student-finance-api](https://github.com/JackMadeley/uk-student-finance-api) (MIT).

### Goals and ISAs
- **Savings goals:** set a target and a date. Each shows whether you're on track and how much more to save each month.
- **ISA allowance:** tag ISA categories and track the £20,000 tax-year allowance (and the Lifetime ISA's £4,000) across all your accounts. A red pill on the Budget page warns if your plan goes over.

### Summary
- Yearly totals, savings rate, where each month's money goes, assignments by group over the year, and a two-year savings forecast.

### Settings (the ⚙ in the top bar)
- Currency and plan start month.
- Save status, plus JSON backup download and restore.
- A **monthly reminder** you can add to Apple, Google or Outlook calendar: the last day of each month at 6pm.
- Replay the tour, load the example budget, or clear everything.

## Where data lives

- **Database:** `data/budget.db` (SQLite). Set `BUDGET_DB_PATH` to keep it somewhere else, for example a synced folder.
- **Daily copies:** the first save each day also writes `data/backups/budget-YYYY-MM-DD.db`, keeping the last 30.
- **Saving:** changes save automatically. The top bar only shows a message if saving fails ("Can't reach the server, retrying").
- **Inspecting it:** the database uses ordinary tables you can query with any SQLite tool, for example:
  `sqlite3 data/budget.db "select name, kind from categories"`.
- **Access:** the server listens on `127.0.0.1` only, and there's no login. Don't expose it to a network.

## Tech

- **Front end:** React 18, TypeScript and Vite, with Zustand for state, Recharts for charts and plain CSS.
- **Server:** Fastify 5 on Node, with SQLite through Node's built-in `node:sqlite` (Node 22.5 or later). There are no native modules.
- **Tests:** Vitest.

See [CLAUDE.md](CLAUDE.md) for how the code fits together.
