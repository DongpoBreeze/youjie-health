import { Platform } from 'react-native';

export type PwaSwState = 'unsupported' | 'dev' | 'registering' | 'ready' | 'update-available' | 'error';

export type WebPwaState = {
  enabled: boolean;
  standalone: boolean;
  canInstall: boolean;
  iosInstallHint: boolean;
  swState: PwaSwState;
};

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
};

let initialized = false;
let deferredPrompt: BeforeInstallPromptEvent | null = null;
let waitingWorker: ServiceWorker | null = null;
let userRequestedReload = false;
const listeners = new Set<(state: WebPwaState) => void>();

let state: WebPwaState = {
  enabled: false,
  standalone: false,
  canInstall: false,
  iosInstallHint: false,
  swState: 'unsupported',
};

function emit() {
  for (const listener of listeners) listener(state);
}

function setState(patch: Partial<WebPwaState>) {
  state = { ...state, ...patch };
  emit();
}

function isStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false;
  const mediaStandalone = typeof window.matchMedia === 'function'
    && window.matchMedia('(display-mode: standalone)').matches;
  const iosStandalone = Boolean((navigator as { standalone?: boolean } | undefined)?.standalone);
  return mediaStandalone || iosStandalone;
}

function isIosSafariHint(standalone: boolean): boolean {
  if (standalone || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  const isOtherBrowser = /CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua);
  return isIos && !isOtherBrowser;
}

function hasPwaBuildMeta(): boolean {
  if (typeof document === 'undefined') return false;
  return Boolean(document.querySelector('meta[name="youjie-pwa"][content="enabled"]'));
}

export function getWebPwaState(): WebPwaState {
  return state;
}

export function subscribeWebPwa(listener: (next: WebPwaState) => void): () => void {
  listeners.add(listener);
  listener(state);
  return () => { listeners.delete(listener); };
}

export function initWebPwa(): void {
  if (initialized || Platform.OS !== 'web' || typeof window === 'undefined') return;
  initialized = true;

  const standalone = isStandaloneMode();
  const enabled = hasPwaBuildMeta();
  const swSupported = typeof navigator !== 'undefined' && 'serviceWorker' in navigator;

  setState({
    enabled,
    standalone,
    iosInstallHint: isIosSafariHint(standalone),
    swState: !swSupported ? 'unsupported' : !enabled ? 'dev' : 'registering',
  });

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    setState({ canInstall: true, iosInstallHint: false });
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    setState({ canInstall: false, standalone: true, iosInstallHint: false });
  });

  if (typeof window.matchMedia === 'function') {
    const query = window.matchMedia('(display-mode: standalone)');
    const onChange = () => {
      const nextStandalone = isStandaloneMode();
      setState({ standalone: nextStandalone, iosInstallHint: isIosSafariHint(nextStandalone) });
    };
    query.addEventListener?.('change', onChange);
  }

  if (!enabled || !swSupported) return;

  navigator.serviceWorker.register('./sw.js', { scope: './' })
    .then((registration) => {
      const syncWorkerState = () => {
        waitingWorker = registration.active ? registration.waiting : null;
        setState({
          swState: waitingWorker ? 'update-available' : registration.active ? 'ready' : 'registering',
        });
      };
      const watchInstallingWorker = () => {
        registration.installing?.addEventListener('statechange', syncWorkerState);
        syncWorkerState();
      };
      let reloaded = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (userRequestedReload && !reloaded) {
          reloaded = true;
          window.location.reload();
        } else {
          syncWorkerState();
        }
      });
      registration.waiting?.addEventListener('statechange', syncWorkerState);
      registration.addEventListener('updatefound', watchInstallingWorker);
      watchInstallingWorker();
    })
    .catch(() => {
      setState({ swState: 'error' });
    });
}

export async function promptWebPwaInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  if (!deferredPrompt) return 'unavailable';
  const promptEvent = deferredPrompt;
  deferredPrompt = null;
  await promptEvent.prompt();
  const choice = await promptEvent.userChoice;
  setState({ canInstall: false, standalone: choice.outcome === 'accepted' ? true : isStandaloneMode() });
  return choice.outcome;
}

export function applyWebPwaUpdate(): void {
  if (!waitingWorker) return;
  userRequestedReload = true;
  waitingWorker.postMessage({ type: 'SKIP_WAITING' });
}

export function hasDemoQueryFlag(): boolean {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return false;
  try {
    const params = new URLSearchParams(window.location.search);
    const value = params.get('demo');
    return value === '1' || value === 'true';
  } catch {
    return false;
  }
}
