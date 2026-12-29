import { BackupError, validateAppData, validateFormDrafts } from './backup';
import { emptyData, type AppData } from './types';

export type LocalSnapshot = { storageVersion: 1; data: AppData; drafts: Record<string, unknown> };
export type SnapshotStore = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  withLock?<T>(operation: () => Promise<T>): Promise<T>;
  compareAndSetItem?(key: string, expected: string | null, value: string): Promise<void>;
};

export const DATA_KEY = '@health-compass/data-v1';
export const SNAPSHOT_SIZE_WARNING_BYTES = 8_000_000;
export const WEB_SNAPSHOT_SIZE_WARNING_BYTES = 20_000_000;
const TEMP_KEY = `${DATA_KEY}.tmp`;
const MAX_NEW_FORM_DRAFTS = 8;
const MAX_OTHER_FORM_DRAFTS = 60;

export const isTransientDraftKey = (key: string) => /^(?:meal|training)-new-/.test(key);

export function limitNewFormDrafts(drafts: Record<string, unknown>): Record<string, unknown> {
  const transient: string[] = [];
  const other: string[] = [];
  for (const key of Object.keys(drafts)) (isTransientDraftKey(key) ? transient : other).push(key);
  if (transient.length <= MAX_NEW_FORM_DRAFTS && other.length <= MAX_OTHER_FORM_DRAFTS) return drafts;
  // JSON preserves these string keys in insertion order, oldest write first.
  const limited = { ...drafts };
  for (const key of transient.slice(0, Math.max(0, transient.length - MAX_NEW_FORM_DRAFTS))) delete limited[key];
  for (const key of other.slice(0, Math.max(0, other.length - MAX_OTHER_FORM_DRAFTS))) delete limited[key];
  return limited;
}

function validateLocalDrafts(value: unknown): Record<string, unknown> {
  const drafts = value && typeof value === 'object' && !Array.isArray(value)
    ? limitNewFormDrafts(value as Record<string, unknown>) : value;
  return validateFormDrafts(drafts);
}

export function parseLocalSnapshot(raw: string | null): LocalSnapshot {
  if (raw === null) return { storageVersion: 1, data: emptyData(), drafts: {} };
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new BackupError('invalid-data', '本机数据损坏，未自动清空，以保留原始存储。'); }
  if (value && typeof value === 'object' && 'storageVersion' in value) {
    const snapshot = value as { storageVersion: unknown; data: unknown; drafts: unknown };
    if (snapshot.storageVersion !== 1) throw new BackupError('unsupported-version', '本机存储版本不受支持，未自动清空');
    return { storageVersion: 1, data: validateAppData(snapshot.data), drafts: validateLocalDrafts(snapshot.drafts) };
  }
  return { storageVersion: 1, data: validateAppData(value), drafts: {} };
}

/** One committed key makes data and form drafts an atomic replacement. Failed staging never touches it. */
export class LocalRepository {
  private queue: Promise<unknown> = Promise.resolve();
  private warning: string | undefined;
  private sizeWarning: 'pending' | 'shown' | undefined;
  private lastRead: string | null | undefined;
  private lastReadDrafts: Record<string, unknown> | undefined;
  private readonly sizeWarningBytes: number;

  constructor(private readonly store: SnapshotStore) {
    // The IndexedDB store uses compare-and-set and inlines media in the snapshot.
    this.sizeWarningBytes = store.compareAndSetItem ? WEB_SNAPSHOT_SIZE_WARNING_BYTES : SNAPSHOT_SIZE_WARNING_BYTES;
  }

  run<T>(operation: () => Promise<T>): Promise<T> {
    const pending = this.queue.then(async () => {
      try { return await (this.store.withLock ? this.store.withLock(operation) : operation()); }
      finally { this.lastRead = undefined; this.lastReadDrafts = undefined; }
    });
    this.queue = pending.catch(() => undefined);
    return pending;
  }

  async read(): Promise<LocalSnapshot> {
    const snapshot = parseLocalSnapshot(await this.readRaw());
    this.lastReadDrafts = { ...snapshot.drafts };
    return snapshot;
  }

  async readRaw(): Promise<string | null> {
    const raw = await this.store.getItem(DATA_KEY);
    if (this.store.compareAndSetItem) this.lastRead = raw;
    return raw;
  }

  async cleanupBestEffort(cleanup: () => Promise<void>): Promise<void> {
    try {
      await cleanup();
      this.warning = undefined;
    } catch {
      this.warning = '媒体清理未完成，已保存的数据不受影响。稍后将重试。';
    }
  }

  consumeWarning(): string | undefined {
    const warnings = [this.warning];
    if (this.sizeWarning === 'pending') {
      warnings.push('当前本机记录快照体积较大，建议尽快在设置页导出完整 ZIP 备份。');
      this.sizeWarning = 'shown';
    }
    this.warning = undefined;
    return warnings.filter(Boolean).join(' ') || undefined;
  }

  async commit(snapshot: LocalSnapshot): Promise<void> {
    const previousDrafts = this.lastReadDrafts;
    const drafts = validateLocalDrafts(snapshot.drafts);
    // Replacing an existing property leaves its insertion position unchanged.
    for (const [key, value] of Object.entries(drafts)) {
      if (!isTransientDraftKey(key) && previousDrafts && Object.hasOwn(previousDrafts, key) && previousDrafts[key] !== snapshot.drafts[key]) {
        delete drafts[key];
        drafts[key] = value;
      }
    }
    const safe: LocalSnapshot = { storageVersion: 1, data: validateAppData(snapshot.data), drafts };
    const serialized = JSON.stringify(safe);
    if (this.store.compareAndSetItem) {
      await this.store.compareAndSetItem(DATA_KEY, this.lastRead === undefined ? await this.readRaw() : this.lastRead, serialized);
      this.lastRead = serialized;
    } else {
      await this.store.setItem(TEMP_KEY, serialized);
      try { await this.store.setItem(DATA_KEY, serialized); }
      catch (error) { await this.store.removeItem(TEMP_KEY).catch(() => undefined); throw error; }
      // An interrupted cleanup leaves an ignored candidate, never a partially committed snapshot.
      await this.store.removeItem(TEMP_KEY).catch(() => undefined);
    }
    // Each UTF-16 code unit contributes at most three UTF-8 bytes.
    if (!this.sizeWarning && serialized.length * 3 >= this.sizeWarningBytes
      && new TextEncoder().encode(serialized).byteLength >= this.sizeWarningBytes) this.sizeWarning = 'pending';
  }

  async clear(): Promise<void> {
    await this.store.removeItem(DATA_KEY);
    await this.store.removeItem(TEMP_KEY);
    this.lastRead = null;
    this.lastReadDrafts = undefined;
    if (this.sizeWarning === 'pending') this.sizeWarning = undefined;
    this.warning = undefined;
  }
}
