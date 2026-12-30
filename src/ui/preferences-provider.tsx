import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  AI_CONSENT_KEY, clearAiConsentHosts, DEFAULT_AI_CONSENT, needsAiConsent, parseAiConsent,
  rememberAiConsentHost, serializeAiConsent, setAiConsentAskEveryTime, type AiConsentState,
} from "../ai-consent";
import { parseWeightUnit, serializeWeightUnit, WEIGHT_UNIT_KEY, type WeightDisplayUnit } from "../weight-unit";
import {
  AUTO_PROJECTION_WINDOW, parseProjectionWindow, PROJECTION_WINDOW_KEY, serializeProjectionWindow, type ProjectionWindow,
} from "../weight-projection";

type PreferencesContextValue = {
  weightUnit: WeightDisplayUnit;
  setWeightUnit: (unit: WeightDisplayUnit) => Promise<void>;
  preferencesReady: boolean;
  projectionWindow: ProjectionWindow;
  setProjectionWindow: (window: ProjectionWindow) => Promise<"saved" | "session-only">;
  projectionWindowSaveFailed: boolean;
  aiConsent: AiConsentState;
  needsConsentForHost: (host: string) => boolean;
  rememberConsentHost: (host: string) => Promise<void>;
  clearConsentHosts: () => Promise<void>;
  setAskConsentEveryTime: (askEveryTime: boolean) => Promise<void>;
};

const defaultContext: PreferencesContextValue = {
  weightUnit: "kg",
  setWeightUnit: async () => undefined,
  preferencesReady: false,
  projectionWindow: AUTO_PROJECTION_WINDOW,
  setProjectionWindow: async () => "session-only",
  projectionWindowSaveFailed: false,
  aiConsent: DEFAULT_AI_CONSENT,
  needsConsentForHost: () => true,
  rememberConsentHost: async () => undefined,
  clearConsentHosts: async () => undefined,
  setAskConsentEveryTime: async () => undefined,
};

const PreferencesContext = createContext<PreferencesContextValue>(defaultContext);

function readWebSync(key: string): string | null {
  if (Platform.OS !== "web" || typeof window === "undefined") return null;
  try { return window.localStorage.getItem(key); } catch { return null; }
}

async function readStored(key: string): Promise<string | null> {
  if (Platform.OS === "web") return readWebSync(key);
  try { return await AsyncStorage.getItem(key); } catch { return null; }
}

async function writePreference(key: string, value: string): Promise<void> {
  if (Platform.OS === "web") {
    window.localStorage.setItem(key, value);
    return;
  }
  await AsyncStorage.setItem(key, value);
}

async function writeStored(key: string, value: string): Promise<void> {
  try { await writePreference(key, value); } catch { /* existing best-effort preferences */ }
}

export function PreferencesProvider({ children }: { children: React.ReactNode }) {
  const [weightUnit, setWeightUnitState] = useState<WeightDisplayUnit>(() => parseWeightUnit(readWebSync(WEIGHT_UNIT_KEY)));
  const [projectionWindow, setProjectionWindowState] = useState(() => parseProjectionWindow(readWebSync(PROJECTION_WINDOW_KEY)));
  const [preferencesReady, setPreferencesReady] = useState(Platform.OS === "web");
  const [projectionWindowSaveFailed, setProjectionWindowSaveFailed] = useState(false);
  const projectionWrite = useRef<Promise<void>>(Promise.resolve());
  const [aiConsent, setAiConsentState] = useState<AiConsentState>(() => parseAiConsent(readWebSync(AI_CONSENT_KEY)));
  const consentRef = useRef(aiConsent);
  consentRef.current = aiConsent;

  useEffect(() => {
    if (Platform.OS === "web") return;
    let live = true;
    void Promise.all([readStored(WEIGHT_UNIT_KEY), readStored(PROJECTION_WINDOW_KEY), readStored(AI_CONSENT_KEY)]).then(([rawUnit, rawWindow, rawConsent]) => {
      if (!live) return;
      setWeightUnitState(parseWeightUnit(rawUnit));
      setProjectionWindowState(parseProjectionWindow(rawWindow));
      const parsedConsent = parseAiConsent(rawConsent);
      consentRef.current = parsedConsent;
      setAiConsentState(parsedConsent);
      setPreferencesReady(true);
    });
    return () => { live = false; };
  }, []);

  const setWeightUnit = useCallback(async (unit: WeightDisplayUnit) => {
    setWeightUnitState(unit);
    await writeStored(WEIGHT_UNIT_KEY, serializeWeightUnit(unit));
  }, []);

  const setProjectionWindow = useCallback(async (next: ProjectionWindow) => {
    const serialized = serializeProjectionWindow(next);
    setProjectionWindowState(next);
    setProjectionWindowSaveFailed(false);
    const write = projectionWrite.current.then(() => writePreference(PROJECTION_WINDOW_KEY, serialized));
    const settled = write.catch(() => undefined);
    projectionWrite.current = settled;
    try {
      await write;
      return "saved" as const;
    } catch {
      if (projectionWrite.current === settled) setProjectionWindowSaveFailed(true);
      return "session-only" as const;
    }
  }, []);

  const commitConsent = useCallback(async (update: (current: AiConsentState) => AiConsentState) => {
    const next = update(consentRef.current);
    consentRef.current = next;
    setAiConsentState(next);
    await writeStored(AI_CONSENT_KEY, serializeAiConsent(next));
  }, []);

  const needsConsentForHost = useCallback((host: string) => needsAiConsent(consentRef.current, host), []);
  const rememberConsentHost = useCallback((host: string) => commitConsent((current) => rememberAiConsentHost(current, host)), [commitConsent]);
  const clearConsentHosts = useCallback(() => commitConsent(clearAiConsentHosts), [commitConsent]);
  const setAskConsentEveryTime = useCallback(
    (askEveryTime: boolean) => commitConsent((current) => setAiConsentAskEveryTime(current, askEveryTime)),
    [commitConsent],
  );

  const value = useMemo<PreferencesContextValue>(() => ({
    weightUnit,
    setWeightUnit,
    preferencesReady,
    projectionWindow,
    setProjectionWindow,
    projectionWindowSaveFailed,
    aiConsent,
    needsConsentForHost,
    rememberConsentHost,
    clearConsentHosts,
    setAskConsentEveryTime,
  }), [
    weightUnit, setWeightUnit, preferencesReady, projectionWindow, setProjectionWindow, projectionWindowSaveFailed,
    aiConsent, needsConsentForHost, rememberConsentHost, clearConsentHosts, setAskConsentEveryTime,
  ]);

  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function usePreferences(): PreferencesContextValue {
  return useContext(PreferencesContext);
}
