import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { currentMonth } from './model/months';
import { emptyData } from './model/seed';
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
        Your budget is stored by a small local server. Start it from the project folder with <code>npm run dev</code>,
        then reload this page.
      </div>
    </div>
  );
}

async function boot() {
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
