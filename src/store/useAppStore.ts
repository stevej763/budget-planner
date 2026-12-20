import { create } from 'zustand';
import { currentMonth, type Month } from '../model/months';
import { savePrefs } from './persistence';

export type SaveStatus = 'saved' | 'saving' | 'offline' | 'error' | 'locked';

export const SAVE_LABELS: Record<SaveStatus, string> = {
  saved: 'Saved',
  saving: 'Saving…',
  offline: 'Can’t reach the server, retrying',
  error: 'Couldn’t save, retrying',
  locked: 'Sign in to save your changes',
};

interface AppState {
  saveStatus: SaveStatus;
  toast: string | null;
  /** First month shown in the budget grid. */
  viewStart: Month;
  collapsedGroups: Record<string, boolean>;
  tourOpen: boolean;
  /** Asks the budget grid to open its "add" input for a row type (consumed once). */
  pendingAdd: 'income' | null;
  showToast: (message: string) => void;
  setViewStart: (m: Month) => void;
  toggleGroup: (id: string) => void;
  startTour: () => void;
  endTour: () => void;
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;

export const useAppStore = create<AppState>((set) => ({
  saveStatus: 'saved',
  toast: null,
  viewStart: currentMonth(),
  collapsedGroups: {},
  tourOpen: false,
  pendingAdd: null,
  showToast: (message) => {
    clearTimeout(toastTimer);
    set({ toast: message });
    toastTimer = setTimeout(() => set({ toast: null }), 2600);
  },
  setViewStart: (viewStart) => set({ viewStart }),
  toggleGroup: (id) => set((s) => ({ collapsedGroups: { ...s.collapsedGroups, [id]: !s.collapsedGroups[id] } })),
  startTour: () => {
    location.hash = '#/budget';
    set({ tourOpen: true });
  },
  endTour: () => {
    set({ tourOpen: false });
    savePrefs({ tutorialDone: true }).catch((err) => console.error('Could not save tour progress', err));
  },
}));
