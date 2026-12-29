import {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { clearDraft, loadDraft, saveDraft } from "../storage";

export type FormSession = {
  id: number;
  epoch: number;
  mealDraftKey?: string;
  trainingDraftKey?: string;
  isActive: () => boolean;
  requestClose?: () => void;
};

class DraftReadError extends Error {}

async function persistOnClose<T>(save: () => Promise<T>): Promise<T | true> {
  try { return await save(); }
  catch (error) {
    if (error instanceof DraftReadError) return true;
    throw error;
  }
}

export function useFormSession(
  session: FormSession,
  callbacks: {
    onClose: () => void;
    onError: (error: unknown) => void;
    beforeClose?: () => Promise<unknown>;
  },
) {
  type Operation = "save" | "close" | "media" | null;
  const [operation, setOperation] = useState<Operation>(null);
  const running = useRef<Operation>(null);
  const mounted = useRef(true);
  const latest = useRef(callbacks);
  latest.current = callbacks;
  const isActive = useCallback(
    () => mounted.current && session.isActive(),
    [session],
  );
  const isIdle = useCallback(
    () => isActive() && running.current === null,
    [isActive],
  );
  const begin = useCallback(
    (next: Exclude<Operation, null>) => {
      if (!isIdle()) return false;
      running.current = next;
      setOperation(next);
      return true;
    },
    [isIdle],
  );
  const endOperation = useCallback(() => {
    running.current = null;
    if (isActive()) setOperation(null);
  }, [isActive]);
  const requestClose = useCallback(() => {
    if (!begin("close")) return;
    void (async () => {
      try {
        if (latest.current.beforeClose) await persistOnClose(latest.current.beforeClose);
        if (isActive()) latest.current.onClose();
      } catch (error) {
        if (isActive()) latest.current.onError(error);
      } finally {
        endOperation();
      }
    })();
  }, [begin, endOperation, isActive]);

  useEffect(() => {
    mounted.current = true;
    session.requestClose = requestClose;
    return () => {
      mounted.current = false;
      if (session.requestClose === requestClose) session.requestClose = undefined;
    };
  }, [requestClose, session]);

  return {
    saving: operation === "save",
    closing: operation === "close",
    busy: operation === "media",
    beginSave: () => begin("save"),
    beginMedia: () => begin("media"),
    endOperation,
    isActive,
    isIdle,
    requestClose,
  };
}

export function compatibleDraft(reference: unknown, value: unknown): boolean {
  if (reference === undefined)
    return value === undefined || typeof value === "string";
  if (Array.isArray(reference))
    return (
      Array.isArray(value) &&
      value.length <= 120 &&
      value.every((entry) => compatibleDraft(reference[0], entry))
    );
  if (reference && typeof reference === "object") {
    if (!value || typeof value !== "object" || Array.isArray(value))
      return false;
    return Object.entries(reference).every(
      ([key, entry]) =>
        !(key in value) ||
        // JSON draft restoration reinstates explicit media removals as own
        // undefined aliases. Other fields retain their existing type checks.
        ((key === "imageUri" || key === "afterImageUri") && Object.hasOwn(value, key) && (value as Record<string, unknown>)[key] === undefined) ||
        compatibleDraft(entry, (value as Record<string, unknown>)[key]),
    );
  }
  return typeof reference === typeof value;
}

function sameFormValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (!left || !right || typeof left !== "object" || typeof right !== "object"
    || Array.isArray(left) !== Array.isArray(right)) return false;
  const entries = Object.entries(left);
  return entries.length === Object.keys(right).length && entries.every(([key, value]) =>
    Object.hasOwn(right, key) && sameFormValue(value, (right as Record<string, unknown>)[key]),
  );
}

export function useFormDraft<T extends object>(
  key: string,
  initial: T,
  session?: FormSession,
  options?: { restore: (value: unknown) => Partial<T> },
) {
  const [form, setFormState] = useState(initial);
  const [loaded, setLoaded] = useState(false);
  const [draftError, setDraftError] = useState("");
  const [saved, setSaved] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const readFailed = useRef(false);
  const existingDraft = useRef<Partial<T> | null>(null);
  const latestInitial = useRef(initial);
  latestInitial.current = initial;
  const restore = useRef(options?.restore);
  restore.current = options?.restore;
  const current = useRef(form);
  const active = useRef(true);
  const stopped = useRef(false);
  const edited = useRef(new Set<keyof T>());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const hydration = useRef<Promise<void>>(Promise.resolve());
  const isNewForm = /^(?:meal|training|sleep)-new(?:-|$)/.test(key);
  const isSavedMeal = key.startsWith("meal-") && !isNewForm;
  current.current = form;
  const isActive = useCallback(
    () => active.current && (!session || session.isActive()),
    [session],
  );
  const setForm = useCallback<Dispatch<SetStateAction<T>>>(
    (update) => {
      if (!isActive() || stopped.current) return;
      const previous = current.current;
      const next =
        typeof update === "function"
          ? (update as (value: T) => T)(previous)
          : update;
      for (const field of Object.keys(next) as (keyof T)[])
        if (!Object.is(previous[field], next[field])) edited.current.add(field);
      if (isSavedMeal) {
        const photoFields = ["imageUri", "beforeImageUris", "afterImageUri"] as (keyof T)[];
        // Persist the photo group together so an omitted after URI can encode a removal.
        if (photoFields.some((field) => edited.current.has(field))) {
          for (const field of photoFields)
            if (Object.hasOwn(next, field)) edited.current.add(field);
        }
        if (edited.current.has("foodName" as keyof T) && Object.hasOwn(next, "foodNameSource"))
          edited.current.add("foodNameSource" as keyof T);
      }
      current.current = next;
      setFormState(next);
    },
    [isActive, isSavedMeal],
  );

  const persist = useCallback(async () => {
    if (!isActive() || stopped.current) return false;
    if (timer.current) clearTimeout(timer.current);
    await hydration.current;
    if (!isActive() || stopped.current) return false;
    if (readFailed.current) throw new DraftReadError("草稿读取失败，未覆盖原草稿；请先重试读取。");
    let value = existingDraft.current;
    if (isNewForm && edited.current.size > 0) value = current.current;
    if (!isNewForm && (value || edited.current.size > 0)) {
      const changes: Partial<T> = { ...value };
      for (const field of edited.current) changes[field] = current.current[field];
      if (isSavedMeal && Object.hasOwn(changes, "imageUri") && !Object.hasOwn(changes, "afterImageUri")) {
        // The loader derives a before-photo list for legacy primary-only drafts.
        // Writing that list would turn an inherited after photo into a removal.
        delete changes["beforeImageUris" as keyof T];
      }
      value = changes;
    }
    if (value === null) return true;
    const pending = queue.current.then(async () => {
      if (!isActive() || stopped.current) return false;
      await saveDraft(key, value);
      return isActive() && !stopped.current;
    });
    queue.current = pending.catch(() => undefined);
    try {
      const written = await pending;
      if (!written || !isActive() || stopped.current) return false;
      setSaved(true);
      setDraftError("");
      return true;
    } catch (error) {
      if (!isActive() || stopped.current) return false;
      setSaved(false);
      setDraftError(
        `草稿保存失败：${error instanceof Error ? error.message : "请重试"}`,
      );
      throw error;
    }
  }, [isActive, isNewForm, isSavedMeal, key]);

  useEffect(() => {
    let live = true;
    active.current = true;
    stopped.current = false;
    hydration.current = loadDraft<unknown>(key)
      .then((draft) => {
        if (!live || !isActive()) return;
        const base = latestInitial.current;
        if (draft !== null && restore.current) draft = restore.current(draft);
        else if (draft !== null && !compatibleDraft(base, draft))
          throw new Error("草稿字段不兼容，当前表单保留原始记录内容");
        existingDraft.current = draft as Partial<T> | null;
        if (draft || base !== initial) {
          const next = { ...base };
          for (const field of Object.keys(base) as (keyof T)[]) {
            if (edited.current.has(field)) next[field] = current.current[field];
            else if (draft && Object.hasOwn(draft, field)) next[field] = (draft as T)[field];
          }
          current.current = next;
          setFormState(next);
        }
        readFailed.current = false;
        setDraftError("");
        setLoaded(true);
      })
      .catch((error) => {
        if (live && isActive()) {
          readFailed.current = true;
          setDraftError(
            `读取草稿失败：${error instanceof Error ? error.message : "请重试"}`,
          );
          setLoaded(true);
        }
      });
    return () => {
      live = false;
      active.current = false;
      stopped.current = true;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [isActive, key, loadAttempt]);

  useEffect(() => {
    if (!isSavedMeal || !isActive() || stopped.current) return;
    // MealForm recreates its initial arrays and objects on each render.
    const previous = current.current;
    const draft = existingDraft.current;
    let next = previous;
    for (const field of Object.keys(initial) as (keyof T)[]) {
      if (edited.current.has(field) || (draft && Object.hasOwn(draft, field))) continue;
      if (sameFormValue(previous[field], initial[field])) continue;
      if (next === previous) next = { ...previous };
      next[field] = initial[field];
    }
    if (next !== previous) {
      current.current = next;
      setFormState(next);
    }
  }, [initial, isActive, isSavedMeal]);

  useEffect(() => {
    if (!loaded || !isActive() || stopped.current || readFailed.current) return;
    if (!existingDraft.current && edited.current.size === 0) return;
    setSaved(false);
    timer.current = setTimeout(() => {
      void persist().catch(() => undefined);
    }, 350);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [form, isActive, loaded, persist]);

  const finish = useCallback(async () => {
    if (!isActive()) return false;
    if (readFailed.current) throw new Error("草稿读取失败，未清除原草稿。");
    stopped.current = true;
    if (timer.current) clearTimeout(timer.current);
    await queue.current;
    if (!isActive()) return false;
    await clearDraft(key);
    return isActive();
  }, [isActive, key]);

  const saveBeforeClose = useCallback(
    async (close: () => void) => {
      if ((await persistOnClose(persist)) && isActive()) close();
    },
    [isActive, persist],
  );

  return {
    form,
    setForm,
    loaded,
    draftError,
    saved,
    readFailed: readFailed.current,
    retryLoad: () => { setLoaded(false); setLoadAttempt((value) => value + 1); },
    persist,
    finish,
    saveBeforeClose,
  };
}
