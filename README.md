# Budget Planner

A spreadsheet-style, zero-based budget planner that runs on your own computer or home server. You give every pound of income a job each month, set up regular bills once, and see where your money and savings are heading.

The budget is stored in a SQLite database file on the machine running it, behind a password. Nothing is sent anywhere else.

## Getting started

```sh
npm install
npm run set-password   # choose the password the app asks for (at least 10 characters)
npm run dev            # app on http://localhost:5173, API on 127.0.0.1:5318 (both reload on changes)
```

Open the app and log in with that password. The first time it opens, a short tour shows where everything goes. You can replay it from **?** in the top bar or from Settings.

Other commands:

```sh
npm start             # build once and serve everything from http://localhost:5318
npm run set-password  # set or reset the password (logs every device out)
npm test              # unit tests: budget maths, PAYE, ISA, store, database, login and API
npm run build         # type-check and build the front end into dist/
```

### Running in Docker

```sh
docker compose up -d --build                                   # app on http://localhost
docker compose exec budget node build/server.js set-password  # once, to choose the password
```

- **Where it's reachable:** by default the container publishes port 80 on `127.0.0.1` only. See [Running on a home server](#running-on-a-home-server) to open it to your network.
- **Where data lives:** by default its database and daily backups are in `~/Budget/Data`, separate from the `./data` folder that `npm run dev` uses.
- **Settings:** come from environment variables or a `.env` file next to `docker-compose.yml`. `.env.example` lists them all.
- **Health check:** the compose file checks `/api/health` every 30 seconds. It needs no login and only answers `{ "ok": true }`.

### Running on a home server

The app can run on another machine on your home network, behind a reverse proxy that provides HTTPS. Anyone who can reach it still needs the password.

1. **Copy the project** to the server, or clone it there. Docker builds the image for the server's own processor (Intel or ARM).
2. **Create `.env`** from the example and edit it:
   ```sh
   cp .env.example .env
   ```
   | Variable | What it does | Default |
   |---|---|---|
   | `BUDGET_BIND` | Address the app is published on. `127.0.0.1` if the proxy runs on the same server, `0.0.0.0` (or the server's LAN address) if it's on another machine. | `127.0.0.1` |
   | `BUDGET_PORT` | Port it's published on. | `80` |
   | `BUDGET_DATA_DIR` | Folder for the database and daily backups. | `~/Budget/Data` |
   | `TRUST_PROXY` | The proxy's address (or `true`). Lets the app see each device's real address, for the wrong-password limits, and know the connection is HTTPS, so the login cookie is marked Secure. | not set |
   | `BUDGET_ALLOWED_ORIGINS` | Only needed if the proxy doesn't pass on the `Host` header: the address you open the app at, e.g. `https://budget.home.lan`. | not set |
3. **Move your data across** (optional). On the laptop, stop the container first so the database is fully written out, then copy the whole folder:
   ```sh
   docker compose stop                                  # on the laptop
   rsync -a ~/Budget/Data/ server:/srv/budget/data/     # to wherever BUDGET_DATA_DIR points
   ```
   Make sure the container can write to it: it runs as the `node` user (uid 1000), e.g. `sudo chown -R 1000:1000 /srv/budget/data`.
4. **Start it and set the password** on the server:
   ```sh
   docker compose up -d --build
   docker compose exec budget node build/server.js set-password
   ```
5. **Point the reverse proxy** at `http://<BUDGET_BIND>:<BUDGET_PORT>` and give it your certificate.
   - It should pass on the `Host` header and set `X-Forwarded-For` and `X-Forwarded-Proto`. Caddy does by default. For nginx, add `proxy_set_header Host $host;`, `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;` and `proxy_set_header X-Forwarded-Proto $scheme;`.
   - If the app is published on `0.0.0.0`, devices could skip the proxy and use plain HTTP. Prefer `127.0.0.1` with the proxy on the same server, or block the port with the server's firewall so only the proxy can reach it.
6. **Stop the laptop copy** for good with `docker compose down`, so there aren't two budgets.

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

### Logging in
- **One password** protects the whole app. There are no usernames. Set it with `set-password` on the server (see above); nobody can set it from the browser.
- **Staying logged in:** each device stays logged in for 30 days after it was last used, including across server restarts.
- **Settings, Login:** log out, log out every other device, or change the password (which also logs out every other device).
- **Wrong passwords:** after 5 wrong tries from one device, or 20 from all devices together, logins pause for 15 minutes.
- **Logged out mid-edit:** if a session ends while you're working (it expired, or you logged out elsewhere), a login box appears over the page. Changes you made in the meantime are kept and saved once you log in.
- **Forgotten password:** run `set-password` again on the server.

### Student loan
- Shows your balance, interest rate, and this academic year's repayments and interest, read from the Student Finance website (Student Loans Company). Each check is kept, so you can see the balance over time.
- **When it's paid off:** projects the balance month by month from the latest figures (interest at the current rate, then your repayment) and shows when it's paid off, or, for Plan 2, when it's written off (30 years after the April you were first due to repay). The monthly repayment comes from a Plan 2 salary on the Salary page, or your average so far this tax year; you can try other amounts. It's a guide: real rates and repayments change each year.
- **Student Finance login:** enter your Student Finance username, password and secret answer on the page. Only the **username** is saved. The password and secret answer stay in the server's memory and are never written to the database, backups or logs. When the app restarts (a Docker restart or rebuild, a reboot, or `npm run dev` reloading the server), you'll be asked for them again. **Forget password** clears them straight away.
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
- Log out, log out other devices, and change the password.
- Save status, plus JSON backup download and restore.
- A **monthly reminder** you can add to Apple, Google or Outlook calendar: the last day of each month at 6pm.
- Replay the tour, load the example budget, or clear everything.

## Where data lives

- **Database:** `data/budget.db` (SQLite). Set `BUDGET_DB_PATH` to keep it somewhere else, for example a synced folder.
- **Daily copies:** the first save each day also writes `data/backups/budget-YYYY-MM-DD.db`, keeping the last 30.
- **Saving:** changes save automatically. The top bar only shows a message if saving fails ("Can't reach the server, retrying").
- **Inspecting it:** the database uses ordinary tables you can query with any SQLite tool, for example:
  `sqlite3 data/budget.db "select name, kind from categories"`.
- **Access:** every page of data needs the password. The server listens on `127.0.0.1` unless `HOST` says otherwise (the Docker image listens inside the container and `BUDGET_BIND` decides where it's published). Keep it on your home network behind HTTPS; it isn't hardened for the open internet.
- **What's stored for logins:** only a scrypt hash of the password and SHA-256 hashes of session tokens, in the `meta` and `sessions` tables.

## Tech

- **Front end:** React 18, TypeScript and Vite, with Zustand for state, Recharts for charts and plain CSS.
- **Server:** Fastify 5 on Node, with SQLite through Node's built-in `node:sqlite` (Node 22.5 or later). There are no native modules.
- **Tests:** Vitest.

See [CLAUDE.md](CLAUDE.md) for how the code fits together.
