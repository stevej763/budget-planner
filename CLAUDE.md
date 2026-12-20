# CLAUDE.md

A guide for agents working on this repo. Read it before changing anything. The README covers what the app does for its user.

## Commands

```sh
npm run dev        # Vite on :5173 (proxies /api) + Fastify API on 127.0.0.1:5318, both watching
npm test           # Vitest: src/**/*.test.ts and server/**/*.test.ts
npx tsc -b         # type-check (strict, noUnusedLocals/Parameters)
npm start          # vite build, then the server serves dist/ on :5318
npm run reset-password         # forget the stored password so APP_DEFAULT_PASSWORD signs in again
docker compose up -d --build   # container, configured by .env (see .env.example); port 80 on the LAN, data in ./data
```

The server needs `APP_USERNAME` and `APP_DEFAULT_PASSWORD` or it won't start. `npm run dev`, `npm start` and `npm run reset-password` read them from `.env` if there is one (`tsx --env-file-if-exists`).

Run `npx tsc -b && npm test` before saying a change is done. The build is `tsc -b && vite build`.

## Safety rules learned the hard way

- **Test on a throwaway server by default.** Start your own server on port 5399 with an in-memory database (see "Browser testing"), test against it, then stop it. Only use `npm run dev` if the user asks.
- **Never test with Docker Compose.** The Docker container (`docker compose`, http://localhost, or on the user's home server) is the user's live copy of the app, with their real data in the project's `data/` folder (mounted at `/data`). Don't test against it, and don't run `docker compose up`, `down` or `build`, or rebuild the image, as part of testing.
- **Never test against the user's running app or real database.** The user often has `npm run dev` running on :5173/:5318, which uses `data/budget.db`. An earlier session ran browser tests against it and wrote test data into their budget. Before any browser test:
  1. Check the ports with `lsof -nP -iTCP:5173 -iTCP:5318 -iTCP:5399 -sTCP:LISTEN`.
  2. Run your own throwaway server instead (see "Browser testing").
  3. Stop it afterwards.
- **Only read the user's database**, with `sqlite3 data/budget.db "…"`. The server migrates it automatically on start. Don't write to it, and don't run `reset-password` against it.
- **Don't commit or push** unless the user asks.
- **No native npm dependencies.** npm on this machine blocks install scripts, so packages like `better-sqlite3` won't build. That's why the server uses `node:sqlite`.
- **Never send requests to the real Student Finance site** in tests or browser checks. Use `fakeSlc()` from `server/studentLoan/fake.ts`. The password and secret answer are only ever held in memory (in `studentLoanRoutes`); keep them out of the db, logs, responses and error messages.
- **Everything is behind the sign-in.** Docker Compose publishes the app on the user's home network (deliberately simple: no proxy needed). The sign-in deliberately works like the user's Folio app (`~/dev/finance/folio`, Spring Security): keep them alike. So:
  - Every `/api` route needs a session unless it's marked `config: { public: true }`. Only health, `me`, login and logout are public; don't add more without a good reason.
  - A session signed in with the default password gets 403 everywhere except routes marked `beforePasswordSet` (only choosing a password). `auth.test.ts` checks every registered route for both.
  - The password can only be chosen with the current one, or with `APP_DEFAULT_PASSWORD` while none is stored. Never add another way to set it from the browser.
  - Store only hashes: scrypt for the password, SHA-256 for session tokens. Never log, return or store either in plain text.
  - Requests that change things must pass the same-origin check in `auth.ts`. Use JSON bodies.
  - Outside Docker the server binds `HOST` (default `127.0.0.1`). `docker-compose.yml` publishes on every interface (`BUDGET_PORT`, default 80) on purpose, so the user can reach it from the LAN: don't put network-access knobs back.

## Architecture

```
src/model/       pure, framework-free logic (all unit-tested)
  types.ts       BudgetData and everything in it
  months.ts      'YYYY-MM' helpers
  money.ts       pence formatting and parsing
  calc.ts        cell values, totals, Left to assign, savings, goals, estimates
  paye.ts        UK PAYE: tax-year rates, tax codes, payslips
  isa.ts         ISA allowance per tax year
  studentLoan.ts student loan payoff projection, Plan 2 write-off, repayment estimates
  view.ts        which months the Budget grid shows per layout
  reminder.ts    monthly reminder .ics builder
  validate.ts    validateBudget(): shared by the server (PUT) and JSON import
  seed.ts        sampleData() / emptyData()
src/store/
  useBudgetStore.ts   Zustand store holding BudgetData, with undo/redo and all mutations
  useAppStore.ts      UI-only state: save status, toast, grid focus month, tour, collapsed groups
  saveQueue.ts        debounced whole-document PUT with versioning and retry
  persistence.ts      API client + JSON export/import
  backup.ts           download/restore helpers (downloadFile)
  auth.ts             api(): fetch that locks the app on 401; me/sign-in/sign-out/password calls; useAuthStore
src/components/  grid/BudgetGrid.tsx (the spreadsheet), ui.tsx (MoneyInput, MonthSelect,
                 InlineText, Menu/useMenu, Popover, PillPopover), dialogs, Tour,
                 SignInScreen/ChoosePasswordScreen, ChangePasswordForm, UserMenu
src/pages/       one component per route (#/budget, #/recurring, #/salary, #/student-loan, #/goals, #/summary, #/settings)
server/
  db.ts          node:sqlite schema migrations, loadBudget/saveBudget, prefs, sessions, daily snapshots
  app.ts         buildApp(): Fastify routes (testable with inject); trustProxy
  auth.ts        sign-in (like Folio's): default password, then a chosen one (scrypt); session cookies;
                 the /api guard and same-origin check; wrong-password lockout
  testing.ts     test helpers: TEST_AUTH, signIn(), loggedIn(app, db) makes app.inject send a session cookie
  studentLoan/   reads the balance from Student Finance (no API, so it signs in like a browser)
    client.ts    the sign-in flow, step by step, as the live site does it (documented at the top)
    browser.ts   cookie jar (RFC 6265), redirects (up to 20), form posts, request trace
    pages.ts     Page (parsed once): what kind it is, its forms; readBalancePage()
    errors.ts    SlcError: user message plus detail/trace that never hold login details or token values
    tlsChain.ts  fetches a server's missing intermediate certificate (AIA), as browsers do; TLS checks stay on
    routes.ts    /api/student-loan; holds the password in memory only, one check a minute
    fake.ts      replays the live sign-in on .test hosts for tests and browser checks: buildApp({ slc: fakeSlc() })
    fixtures/    the real login and balance page markup, with made-up details
  index.ts       entry point (env: APP_USERNAME, APP_DEFAULT_PASSWORD, SESSION_TIMEOUT, BUDGET_DB_PATH, PORT,
                 HOST; --serve-built; trusts proxies on private networks) and the `reset-password` command
```

### Data flow
1. On boot, `main.tsx` asks `/api/auth/me`. It shows `SignInScreen` until there's a session, then `ChoosePasswordScreen` if `passwordChangeRequired`. Then it gets `/api/budget` and seeds `emptyData()` if the database is empty. It loads the result into `useBudgetStore`, starts `saveQueue`, then gets `/api/prefs`, which may open the tour.
2. **Every change goes through `mutate(fn)`.** It deep-clones `data`, applies `fn` to the clone, and pushes the old copy onto `past`. That's what makes undo/redo work. Never write to `data` directly.
3. `saveQueue` watches `data` and, 400ms after the last change, sends `PUT /api/budget {baseVersion, data}` for the **whole document**.
   - The server runs `validateBudget`, then rewrites every table in one transaction and bumps `meta.version`.
   - A stale `baseVersion` gets a 409 with the server's copy, and the client adopts it ("Loaded newer changes from another window").
   - Network errors retry with backoff.
   - A 401 (session ended) sets `useAuthStore.locked`, which shows `SignInScreen` over the page. The edit stays unsaved and is sent once the user logs back in.
   - **All API calls go through `api()`** in `src/store/auth.ts`, not bare `fetch`, so a lapsed session is handled the same way everywhere.
4. `/api/prefs` (for example `tutorialDone`) is stored separately so it isn't undoable.

### Domain rules
- **Money:** always integer **pence** (`Pence`). Parse with `parseMoney`, display with `formatMoney` / `formatAmount`. Never use floats for amounts.
- **Months:** `'YYYY-MM'` strings, which compare correctly as plain strings. `assignments`, `confirmed` and `notes` are all keyed by `` `${month}|${targetId}` `` (`assignmentKey`).
- **A cell's value:** a manual override (`assignments`) if there is one, otherwise the sum of its recurring rules (`ruleAmount`), otherwise 0. That's `fullValue`.
  - `cellValue` applies the category's `splitShare`, and is what the budget totals use.
  - Editing, copying, `fillRight` and `makeRecurring` must use **`fullValue`**. The user always enters the full bill.
- **Salaries:** a `'paye'` rule's monthly amount is take-home pay, worked out from `rule.salary` with the tax year of that month (April onwards counts as the new tax year).
- **Estimates:** a category with `estimate: true` shows `~` until confirmed. `setCell` confirms automatically for months up to the current month, and `estimatesToConfirm` lists what's still pending.
- **Deleting:** removing a category or income calls `purgeTarget`, which removes its rules, assignments, confirmations, notes and goals. Extend it when you add more data keyed by target id.
- **Yearly figures:** `paye.ts` (`TAX_YEARS`) and `isa.ts` (`LIMITS`) are keyed by the calendar year the tax year starts in.
  - Unknown years fall back to the nearest known year with `assumed: true`, and the UI says so.
  - Update them each April **from GOV.UK sources**, cited in a comment. Don't rely on memory.
  - The tax maths only covers England, Wales and Northern Ireland.

### Adding a field to the budget data
Use this checklist, since several places must agree:
1. `src/model/types.ts`.
2. Both data sets in `src/model/seed.ts`.
3. `src/model/validate.ts`: validate it, and default it when missing so old JSON backups still import.
4. `server/db.ts`:
   - **Add** a new migration to the end of `MIGRATIONS`. Never edit an existing one, because users' databases have already run them.
   - SQLite can't change a CHECK constraint in place, so rebuild the table (see migration 2).
   - Then update `loadBudget` and `saveBudget`.
5. The round-trip test in `server/db.test.ts`, and the expected `user_version` there.
6. `purgeTarget` in `useBudgetStore.ts`, if it's keyed by target.
7. Test fixtures that build `BudgetData` by hand (`calc.test.ts`, `isa.test.ts`).

Optional fields on `Settings` (such as `layout`) are stored as JSON in `meta`. They need validation, but no migration.

### Front-end conventions
- **Styling:** plain CSS. The server sends a strict CSP (`CONTENT_SECURITY_POLICY` in `server/app.ts`): nothing loads from other sites, so fonts and images live in the repo (Public Sans in `src/assets/fonts`, see `styles/fonts.css`). Check the browser console for CSP errors after visual changes. Design tokens are in `styles/tokens.css`: the "ledger pad" palette (pale green paper, green rules, grey for recurring amounts, blue for typed ones, amber and red for status) with a dark mode.
  - Use the tokens and avoid one-off colours.
  - Don't add `!important`. Make the selector more specific instead, and watch rule order inside media queries.
- **Shared components:** use the ones in `ui.tsx` (`useMenu`, `Popover`/`PillPopover`, `MoneyInput`, `MonthSelect`) and the dialog pattern in `SplitDialog`/`IsaDialog` rather than new one-offs.
- **The Budget grid:**
  - Keyboard handling lives on the scroll container (`.grid-scroll`, focusable).
  - `editingRef` stops a blur after Enter/Tab from saving twice.
  - Copy and paste are only handled when the grid itself has focus, never in text boxes inside it.
  - Cells carry `data-cell="rowId|month"`.
  - The Budget page fills the window (`.budget-page` flex column). The grid scrolls internally so its headers, row names and Left to assign stay pinned. Recurring uses the same edge-to-edge treatment (`.wide-page`, `.table-wrap.bleed`).
- **Tour targets:** the tour (`Tour.tsx`) finds elements by `data-tour="…"`: `add-income`, `add-group`, `months`, `left`, `nav-<route>` and `nav-settings` (the cog). Update the tour if you move or rename those elements.
- **Writing in the UI:** sentence case, plain verbs, and money in £. Errors say what happened and how to fix it. No ALL-CAPS labels.

## Testing

- **Unit tests** live next to their code (`*.test.ts`). The maths modules are pure and easy to test. The store tests drive `useBudgetStore.getState()` directly. The API tests use `buildApp({ db: openDb(':memory:') })` with `app.inject`, built with `auth: TEST_AUTH` and wrapped in `loggedIn(app, db)` from `server/testing.ts` so requests carry a session. Pass `now` to `buildApp` to control session expiry and login limits.
- **Vitest and `node:sqlite`:** Vite doesn't recognise `node:sqlite`, so `server/db.ts` loads it with `createRequire`. Keep that.
- **Where to test:** the throwaway server below is the default. Use `npm run dev` only if the user asks, and never the Docker Compose container.
- **Browser testing:** Playwright works, but the bundled Chromium in `~/Library/Caches/ms-playwright` must be the arm64 `chromium_headless_shell-*`. The older x86 build fails with spawn error -88. Install Playwright in the scratchpad, never in the project. Use a throwaway server:

```sh
SP=<scratchpad>; npx vite build --outDir $SP/dist-test --emptyOutDir
(cd $SP && node --import <repo>/node_modules/tsx/dist/loader.mjs -e "
const { buildApp } = await import('<repo>/server/app.ts');
const { openDb, savePrefs, saveBudget } = await import('<repo>/server/db.ts');
const { sampleData } = await import('<repo>/src/model/seed.ts');
const db = openDb(':memory:'); savePrefs(db, { tutorialDone: true }); saveBudget(db, sampleData('2026-12'), 0);
await buildApp({ db, auth: { username: 'test', defaultPassword: 'first-login-key' }, staticDir: '$SP/dist-test' })
  .listen({ host: '127.0.0.1', port: 5399 });
" &)
# ...drive http://localhost:5399 with Playwright: sign in as test / first-login-key, choose a password
#    (at least 10 characters, not containing "test"), then take screenshots...
pkill -f "port: 5399"; rm -rf $SP/dist-test
```

Check desktop (1280–1440px wide) and phone (390px) widths, plus dark mode for visual changes.

If the newest Playwright wants a Chromium build that isn't in the cache, pass `executablePath` to the newest cached arm64 `chromium_headless_shell-*/chrome-headless-shell-mac-arm64/chrome-headless-shell` rather than downloading.
