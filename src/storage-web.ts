import { BackupError } from './backup';
import type { SnapshotStore } from './local-store';

const DATABASE_NAME = 'health-compass-local-v1';
const SNAPSHOT_LOCK = 'youjie-health-snapshot-v1';
const SYNC_CHANNEL = 'youjie-health-sync';
let opening: Promise<IDBDatabase> | undefined;
let syncChannel: BroadcastChannel | undefined;
const downloadUrls = new Set<string>();

function snapshotSyncChannel(): BroadcastChannel | undefined {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return;
  try { return syncChannel ??= new BroadcastChannel(SYNC_CHANNEL); }
  catch { return undefined; }
}

export function notifyWebSnapshotChange(): void {
  try { snapshotSyncChannel()?.postMessage('changed'); }
  catch { /* The snapshot has already committed. */ }
}

export function subscribeToWebSnapshotChanges(onChange: () => void): () => void {
  const channel = snapshotSyncChannel();
  const listener = (event: MessageEvent) => { if (event.data === 'changed') onChange(); };
  channel?.addEventListener('message', listener);
  return () => channel?.removeEventListener('message', listener);
}

function database(): Promise<IDBDatabase> {
  if (opening) return opening;
  opening = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new BackupError('storage-unavailable', '当前浏览器不支持本地持久存储')); return; }
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('snapshots')) db.createObjectStore('snapshots');
      if (!db.objectStoreNames.contains('media')) db.createObjectStore('media');
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); opening = undefined; };
      resolve(db);
    };
    request.onerror = () => { opening = undefined; reject(request.error ?? new Error('浏览器本地存储打开失败')); };
    request.onblocked = () => { opening = undefined; reject(new Error('浏览器本地存储被其他窗口阻塞')); };
  });
  return opening;
}

async function transaction<T>(store: 'snapshots' | 'media', mode: IDBTransactionMode, execute: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await database();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const request = execute(tx.objectStore(store));
    let result: T;
    request.onsuccess = () => { result = request.result; };
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error ?? request.error ?? new Error('浏览器存储空间不足或写入失败'));
    tx.onerror = () => reject(tx.error ?? request.error ?? new Error('浏览器本地存储操作失败'));
  });
}

export const webSnapshotStore: SnapshotStore = {
  async withLock(operation) {
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
    return typeof locks?.request === 'function' ? locks.request(SNAPSHOT_LOCK, operation) : operation();
  },
  async getItem(key) { return await transaction('snapshots', 'readonly', (store) => store.get(key)) ?? null; },
  async setItem(key, value) {
    await transaction('snapshots', 'readwrite', (store) => store.put(value, key));
    autoRequestWebPersistenceOnce();
  },
  async compareAndSetItem(key, expected, value) {
    // IndexedDB rejects stale writes even in browsers without Web Locks.
    const previous = await transaction('snapshots', 'readwrite', (store) => {
      const request = store.get(key);
      request.addEventListener('success', () => {
        if ((request.result ?? null) === expected) store.put(value, key);
      });
      return request;
    });
    if ((previous ?? null) !== expected) throw new BackupError('snapshot-conflict', '另一标签页刚保存了本机数据，请重试本次保存。');
    autoRequestWebPersistenceOnce();
  },
  async removeItem(key) { await transaction('snapshots', 'readwrite', (store) => store.delete(key)); },
};

export async function putWebMedia(key: string, dataUrl: string): Promise<void> {
  await transaction('media', 'readwrite', (store) => store.put(dataUrl, key));
}

export async function webMediaKeys(): Promise<string[]> {
  return (await transaction('media', 'readonly', (store) => store.getAllKeys())).map(String);
}

export async function removeWebMedia(key: string): Promise<void> {
  await transaction('media', 'readwrite', (store) => store.delete(key));
}

export async function clearWebMedia(): Promise<void> {
  await transaction('media', 'readwrite', (store) => store.clear());
}

export function clearWebDownloads(): void {
  for (const url of downloadUrls) URL.revokeObjectURL(url);
  downloadUrls.clear();
}

export function downloadWebFile(bytes: Uint8Array, name: string, mimeType: string): string {
  const blob = new Blob([Uint8Array.from(bytes).buffer], { type: mimeType });
  const url = URL.createObjectURL(blob);
  downloadUrls.add(url);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => { URL.revokeObjectURL(url); downloadUrls.delete(url); }, 60_000);
  return url;
}

export type WebStorageStatus = {
  indexedDbAvailable: boolean;
  persisted: boolean | null;
  canRequestPersist: boolean;
  usageBytes: number | null;
  quotaBytes: number | null;
};

let autoPersistRequested = false;

export async function getWebStorageStatus(): Promise<WebStorageStatus> {
  const indexedDbAvailable = typeof indexedDB !== 'undefined';
  const storage = typeof navigator !== 'undefined' ? navigator.storage : undefined;
  let persisted: boolean | null = null;
  let usageBytes: number | null = null;
  let quotaBytes: number | null = null;
  if (storage) {
    try {
      if (typeof storage.persisted === 'function') persisted = await storage.persisted();
    } catch {
      persisted = null;
    }
    try {
      if (typeof storage.estimate === 'function') {
        const estimate = await storage.estimate();
        if (typeof estimate.usage === 'number' && Number.isFinite(estimate.usage)) usageBytes = estimate.usage;
        if (typeof estimate.quota === 'number' && Number.isFinite(estimate.quota)) quotaBytes = estimate.quota;
      }
    } catch {
      usageBytes = null;
      quotaBytes = null;
    }
  }
  return {
    indexedDbAvailable,
    persisted,
    canRequestPersist: Boolean(storage && typeof storage.persist === 'function'),
    usageBytes,
    quotaBytes,
  };
}

export async function requestWebPersistentStorage(): Promise<boolean> {
  const storage = typeof navigator !== 'undefined' ? navigator.storage : undefined;
  if (!storage || typeof storage.persist !== 'function') return false;
  try {
    return await storage.persist();
  } catch {
    return false;
  }
}

export function autoRequestWebPersistenceOnce(): void {
  if (autoPersistRequested) return;
  autoPersistRequested = true;
  void requestWebPersistentStorage();
}

export function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
