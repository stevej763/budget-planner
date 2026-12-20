import { Unauthorized, useAuthStore } from './auth';
import { putBudget, SaveConflict, SaveRejected } from './persistence';
import { useAppStore } from './useAppStore';
import { useBudgetStore } from './useBudgetStore';

const DEBOUNCE_MS = 400;
const RETRY_MIN_MS = 2_000;
const RETRY_MAX_MS = 30_000;

/**
 * Keeps the server in step with the in-memory budget: debounced, one request at a time,
 * always sending the latest data, retrying with backoff when the server can't be reached.
 */
export function startSaveQueue(initialVersion: number) {
  let version = initialVersion;
  let dirty = false;
  let inFlight = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let retryDelay = RETRY_MIN_MS;
  // Set while applying the server's copy after a conflict, so that change isn't saved straight back.
  let adopting = false;
  // The data the server last refused as invalid. It isn't retried until the user changes something.
  let rejected: unknown;

  const setStatus = (saveStatus: 'saved' | 'saving' | 'offline' | 'error' | 'locked') => useAppStore.setState({ saveStatus });

  const schedule = (delay: number) => {
    clearTimeout(timer);
    timer = setTimeout(flush, delay);
  };

  async function flush() {
    if (inFlight || !dirty) return;
    const data = useBudgetStore.getState().data;
    if (data === rejected) return;
    inFlight = true;
    dirty = false;
    setStatus('saving');
    let saved = false;
    try {
      version = await putBudget(data, version);
      retryDelay = RETRY_MIN_MS;
      saved = true;
      setStatus('saved');
    } catch (err) {
      if (err instanceof SaveConflict) {
        // Another window saved first. Its copy wins; our unsaved edit is dropped.
        version = err.current.version;
        if (err.current.data) {
          adopting = true;
          useBudgetStore.getState().replaceData(err.current.data);
          adopting = false;
        }
        dirty = false;
        setStatus('saved');
        useAppStore.getState().showToast('Loaded newer changes from another window.');
      } else if (err instanceof Unauthorized) {
        // Logged out (the session lapsed or was ended). Keep the edit; it's sent once the login screen is passed.
        dirty = true;
        setStatus('locked');
      } else if (err instanceof SaveRejected) {
        // Retrying the same data would fail the same way. Keep it unsaved and say why; the next edit tries again.
        dirty = true;
        rejected = data;
        setStatus('error');
        console.error('Save refused', err);
        useAppStore.getState().showToast(`Couldn’t save: ${err.message} Undo your last change (⌘Z) and it will save again.`);
      } else {
        dirty = true;
        const offline = err instanceof TypeError; // fetch rejects with TypeError when the server is unreachable
        setStatus(offline ? 'offline' : 'error');
        if (!offline) console.error('Save failed', err);
        schedule(retryDelay);
        retryDelay = Math.min(retryDelay * 2, RETRY_MAX_MS);
      }
    } finally {
      inFlight = false;
    }
    // Edits made while the request was in flight still need saving.
    if (dirty && saved) schedule(0);
  }

  useBudgetStore.subscribe((s, prev) => {
    if (s.data === prev.data || adopting) return;
    dirty = true;
    setStatus('saving');
    schedule(DEBOUNCE_MS);
  });

  useAuthStore.subscribe((s, prev) => {
    if (prev.locked && !s.locked && dirty) schedule(0);
  });

  window.addEventListener('beforeunload', (e) => {
    if (dirty || inFlight) e.preventDefault();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });
}
