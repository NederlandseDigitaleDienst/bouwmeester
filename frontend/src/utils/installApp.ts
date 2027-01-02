/*
 * Installing Bouwmeester on a phone. Chrome hands over its own install window
 * once, while the page loads, so this listens before the app starts. Safari has
 * nothing like it: there someone does it by hand.
 */

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let offered: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();

function setOffered(event: InstallPromptEvent | null) {
  offered = event;
  listeners.forEach((tell) => tell());
}

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  setOffered(event as InstallPromptEvent);
});

export const canInstall = () => offered !== null;

export function onCanInstall(tell: () => void): () => void {
  listeners.add(tell);
  return () => listeners.delete(tell);
}

/** Opens the install window of the browser. Whether someone said yes. */
export async function install(): Promise<boolean> {
  const event = offered;
  if (!event) return false;
  await event.prompt();
  const { outcome } = await event.userChoice;
  // It works only once, whatever the answer was.
  setOffered(null);
  return outcome === 'accepted';
}

/** Bouwmeester runs as an installed app, on any device. */
export const isInstalledApp = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

const isPhoneScreen = () => window.matchMedia('(max-width: 640px) and (pointer: coarse)').matches;

export const isAppOnPhone = () => isInstalledApp() && isPhoneScreen();

export type Toestel = 'iphone' | 'android' | 'computer';

export function toestel(): Toestel {
  if (/iPhone|iPod/.test(navigator.userAgent)) return 'iphone';
  return /Android/.test(navigator.userAgent) ? 'android' : 'computer';
}
