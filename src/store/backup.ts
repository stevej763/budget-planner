import { exportJson, parseImport } from './persistence';
import { useAppStore } from './useAppStore';
import { useBudgetStore } from './useBudgetStore';

/** Saves text as a file through the browser's normal download. */
export function downloadFile(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  // Some browsers start the download after click() returns, so give them a moment before freeing the blob.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadBackup() {
  const json = exportJson(useBudgetStore.getState().data);
  downloadFile(`budget-backup-${new Date().toISOString().slice(0, 10)}.json`, json, 'application/json');
  useAppStore.getState().showToast('Backup downloaded.');
}

/** Replaces all data with a backup file, as one undoable step. */
export async function restoreBackup(file: File) {
  const data = parseImport(await file.text());
  useBudgetStore.getState().mutate((d) => Object.assign(d, data));
  useAppStore.getState().showToast('Backup restored. Press ⌘Z to undo.');
}
