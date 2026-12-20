import { useEffect, useState } from 'react';
import { SignInScreen } from './components/SignInScreen';
import { UserMenu } from './components/UserMenu';
import { Tour } from './components/Tour';
import { BudgetPage } from './pages/BudgetPage';
import { GoalsPage } from './pages/GoalsPage';
import { RecurringPage } from './pages/RecurringPage';
import { SalaryPage } from './pages/SalaryPage';
import { SettingsPage } from './pages/SettingsPage';
import { StudentLoanPage } from './pages/StudentLoanPage';
import { SummaryPage } from './pages/SummaryPage';
import { useAuthStore } from './store/auth';
import { SAVE_LABELS, useAppStore } from './store/useAppStore';
import { useBudgetStore } from './store/useBudgetStore';

const ROUTES = [
  { path: 'budget', label: 'Budget', Page: BudgetPage },
  { path: 'recurring', label: 'Recurring', Page: RecurringPage },
  { path: 'salary', label: 'Salary', Page: SalaryPage },
  { path: 'student-loan', label: 'Student loan', Page: StudentLoanPage },
  { path: 'goals', label: 'Goals', Page: GoalsPage },
  { path: 'summary', label: 'Summary', Page: SummaryPage },
  // Reached from the cog on the right rather than the main nav.
  { path: 'settings', label: 'Settings', Page: SettingsPage, inNav: false },
];

function useRoute() {
  const read = () => location.hash.replace(/^#\/?/, '') || 'budget';
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const onHash = () => setRoute(read());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  return route;
}


const isTyping = (el: Element | null) =>
  el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement;

export function App() {
  const route = useRoute();
  const { undo, redo, past, future } = useBudgetStore();
  const { saveStatus, toast, tourOpen, startTour } = useAppStore();
  const current = ROUTES.find((r) => r.path === route) ?? ROUTES[0];
  const locked = useAuthStore((s) => s.locked);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'z' || isTyping(document.activeElement)) return;
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo]);

  useEffect(() => {
    document.title = `${current.label} – Budget Planner`;
  }, [current]);

  return (
    <div className="app">
      <header className="topbar">
        <span className="brand">Budget Planner</span>
        <nav className="nav" aria-label="Main">
          {ROUTES.filter((r) => r.inNav !== false).map((r) => (
            <a key={r.path} href={`#/${r.path}`} data-tour={`nav-${r.path}`} aria-current={r === current ? 'page' : undefined}>
              {r.label}
            </a>
          ))}
        </nav>
        <div className="topbar-end">
          <button className="btn btn-quiet btn-icon" aria-label="Undo" title="Undo (⌘Z)" disabled={!past.length} onClick={undo}>
            ↶
          </button>
          <button
            className="btn btn-quiet btn-icon"
            aria-label="Redo"
            title="Redo (⇧⌘Z)"
            disabled={!future.length}
            onClick={redo}
          >
            ↷
          </button>
          <button className="btn btn-quiet btn-icon" aria-label="Show the tour" title="Show the tour" onClick={startTour}>
            ?
          </button>
          {/* Only speaks up when saving is failing; otherwise saving happens quietly. */}
          <span className="save-status" data-status={saveStatus} role="status">
            {saveStatus === 'offline' || saveStatus === 'error' || saveStatus === 'locked' ? SAVE_LABELS[saveStatus] : ''}
          </span>
          <UserMenu />
          <a
            href="#/settings"
            className="btn btn-quiet btn-icon cog"
            aria-label="Settings"
            title="Settings"
            data-tour="nav-settings"
            aria-current={current.path === 'settings' ? 'page' : undefined}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
          </a>
        </div>
      </header>
      <main className="page-host">
        <current.Page />
      </main>
      {tourOpen && <Tour />}
      {/* The session lapsed: sign in again over the page, keeping any unsaved changes. */}
      {locked && <SignInScreen overlay />}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
