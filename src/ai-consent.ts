/** Device-local AI data-sharing consent memory, keyed by normalized provider host. */
export const AI_CONSENT_KEY = '@health-compass/ai-consent-v1';

export type AiConsentState = {
  askEveryTime: boolean;
  consentedHosts: string[];
};

export const DEFAULT_AI_CONSENT: AiConsentState = {
  askEveryTime: false,
  consentedHosts: [],
};

export function normalizeConsentHost(host: string): string {
  return host.trim().toLocaleLowerCase();
}

export function parseAiConsent(raw: string | null): AiConsentState {
  if (raw === null) return { ...DEFAULT_AI_CONSENT, consentedHosts: [] };
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ...DEFAULT_AI_CONSENT, consentedHosts: [] };
    }
    const record = parsed as Record<string, unknown>;
    if (record.version !== 1) return { ...DEFAULT_AI_CONSENT, consentedHosts: [] };
    const askEveryTime = Boolean(record.askEveryTime);
    const hosts = Array.isArray(record.consentedHosts)
      ? Array.from(new Set(
        record.consentedHosts
          .filter((item): item is string => typeof item === 'string')
          .map(normalizeConsentHost)
          .filter(Boolean),
      )).slice(0, 64)
      : [];
    return { askEveryTime, consentedHosts: hosts };
  } catch {
    return { ...DEFAULT_AI_CONSENT, consentedHosts: [] };
  }
}

export function serializeAiConsent(state: AiConsentState): string {
  const hosts = Array.from(new Set(
    state.consentedHosts.map(normalizeConsentHost).filter(Boolean),
  )).slice(0, 64);
  return JSON.stringify({
    version: 1,
    askEveryTime: Boolean(state.askEveryTime),
    consentedHosts: hosts,
  });
}

export function needsAiConsent(state: AiConsentState, host: string): boolean {
  const normalized = normalizeConsentHost(host);
  if (!normalized || state.askEveryTime) return true;
  return !state.consentedHosts.includes(normalized);
}

export function rememberAiConsentHost(state: AiConsentState, host: string): AiConsentState {
  const normalized = normalizeConsentHost(host);
  if (!normalized || state.consentedHosts.includes(normalized)) return state;
  return {
    ...state,
    consentedHosts: [...state.consentedHosts, normalized].slice(-64),
  };
}

export function clearAiConsentHosts(state: AiConsentState): AiConsentState {
  return { ...state, consentedHosts: [] };
}

export function setAiConsentAskEveryTime(state: AiConsentState, askEveryTime: boolean): AiConsentState {
  return { ...state, askEveryTime };
}
