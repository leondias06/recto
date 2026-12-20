/**
 * Makes Recto installable as a desktop app (a Progressive Web App).
 * Chrome and Edge fire `beforeinstallprompt` when the app can be installed; we keep the
 * event so the "Install app" button can show the browser's own install dialog.
 */
interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

export function registerInstall() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as InstallPromptEvent;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    notify();
  });
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL }).catch(() => {
        // Offline support is a bonus; the app still works without it.
      });
    });
  }
}

export const canInstall = () => deferred !== null;

export function onInstallChange(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export async function promptInstall() {
  if (!deferred) return;
  const e = deferred;
  await e.prompt();
  await e.userChoice;
  deferred = null;
  notify();
}

/**
 * When Recto is installed, Windows can open PDFs with it ("Open with > Recto").
 * The browser hands those files over through the Launch Queue API.
 */
let launchHandler: ((files: File[]) => void) | null = null;
let pendingLaunch: File[] = [];

interface LaunchParams {
  files: { getFile(): Promise<File> }[];
}

if (typeof window !== 'undefined' && 'launchQueue' in window) {
  (window as unknown as { launchQueue: { setConsumer(fn: (p: LaunchParams) => void): void } }).launchQueue.setConsumer(async (params) => {
    if (!params.files?.length) return;
    const files = await Promise.all(params.files.map((h) => h.getFile()));
    if (launchHandler) launchHandler(files);
    else pendingLaunch.push(...files);
  });
}

export function onLaunchFiles(fn: (files: File[]) => void) {
  launchHandler = fn;
  if (pendingLaunch.length) {
    const files = pendingLaunch;
    pendingLaunch = [];
    fn(files);
  }
  return () => {
    if (launchHandler === fn) launchHandler = null;
  };
}
