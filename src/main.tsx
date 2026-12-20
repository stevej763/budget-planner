import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { LoginScreen } from './components/LoginScreen';
import { currentMonth } from './model/months';
import { emptyData } from './model/seed';
import { fetchAuthStatus } from './store/auth';
import { fetchBudget, fetchPrefs, putBudget, SaveConflict } from './store/persistence';
import { useAppStore } from './store/useAppStore';
import { startSaveQueue } from './store/saveQueue';
import { useBudgetStore } from './store/useBudgetStore';
import './styles/tokens.css';
import './styles/app.css';
import './styles/grid.css';

const root = createRoot(document.getElementById('root')!);

function ServerDown() {
  return (
    <div className="page page-narrow">
      <div className="empty" style={{ marginTop: 40 }}>
        <strong>Can’t reach the budget server</strong>
        Your budget is stored by the Budget Planner server, which isn’t answering. Check it’s running (with Docker, or{' '}
        <code>npm run dev</code> from the project folder), then reload this page.
      </div>
    </div>
  );
}

let started = false;

async function boot() {
  if (started) return;
  let auth;
  try {
    auth = await fetchAuthStatus();
  } catch (err) {
    console.error(err);
    root.render(<ServerDown />);
    return;
  }
  if (!auth.authenticated) {
    root.render(<LoginScreen passwordSet={auth.passwordSet} onLoggedIn={boot} />);
    return;
  }

  let stored;
  try {
    stored = await fetchBudget();
  } catch (err) {
    console.error(err);
    root.render(<ServerDown />);
    return;
  }

  let { version, data } = stored;
  if (!data) {
    // First run against an empty database: start with a blank budget.
    data = emptyData(currentMonth());
    try {
      version = await putBudget(data, version);
    } catch (err) {
      if (err instanceof SaveConflict && err.current.data) {
        // Another window set up the budget first: use that one.
        version = err.current.version;
        data = err.current.data;
      } else {
        console.error(err);
        root.render(<ServerDown />);
        return;
      }
    }
  }

  useBudgetStore.getState().replaceData(data);
  started = true;
  startSaveQueue(version);

  const prefs = await fetchPrefs().catch(() => ({ tutorialDone: true }));
  if (!prefs.tutorialDone) useAppStore.getState().startTour();

  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

boot();
