import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import * as FileSystem from 'expo-file-system/legacy';
import { BackupError } from './backup';
import { DATA_KEY, parseLocalSnapshot, type SnapshotStore } from './local-store';

const POINTER_KEY = `${DATA_KEY}.ptr`;
const TEMP_KEY = `${DATA_KEY}.tmp`;
const SHA256_HEX = /^[a-f0-9]{64}$/;

type SnapshotFingerprint = { bytes?: number; sha256?: string };
type Slot = 'a' | 'b';
type SnapshotPointer = SnapshotFingerprint & { v: 1; slot: Slot; previous?: unknown };
export type NativeRecoverySnapshot = {
  raw: string;
  source: 'current' | 'previous-slot' | 'legacy' | 'corrupt-raw';
  note?: string;
};
type NativeSnapshotStore = SnapshotStore & { readForRecovery(): Promise<NativeRecoverySnapshot | null> };

type NativeSnapshotStoreDeps = {
  asyncStorage: Pick<SnapshotStore, 'getItem' | 'setItem' | 'removeItem'>;
  fileSystem: Pick<typeof FileSystem, 'documentDirectory' | 'makeDirectoryAsync' | 'getInfoAsync' | 'readAsStringAsync' | 'writeAsStringAsync' | 'deleteAsync'>;
  hash: (value: string) => string | Promise<string>;
};

const otherSlot = (slot: Slot): Slot => slot === 'a' ? 'b' : 'a';

function isFingerprint(value: unknown): value is SnapshotFingerprint {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const { bytes, sha256 } = value as SnapshotFingerprint;
  return (bytes === undefined || (Number.isSafeInteger(bytes) && bytes >= 0))
    && (sha256 === undefined || (typeof sha256 === 'string' && SHA256_HEX.test(sha256)));
}

function parsePointer(raw: string): SnapshotPointer {
  let pointer: Partial<SnapshotPointer> | null;
  try { pointer = JSON.parse(raw); }
  catch { throw new BackupError('integrity', '本机快照指针损坏。'); }
  if (pointer?.v !== 1 || (pointer.slot !== 'a' && pointer.slot !== 'b') || !isFingerprint(pointer)) {
    throw new BackupError('integrity', '本机快照指针损坏。');
  }
  return { v: 1, slot: pointer.slot, bytes: pointer.bytes, sha256: pointer.sha256, previous: pointer.previous };
}

export function createNativeSnapshotStore({ asyncStorage, fileSystem, hash }: NativeSnapshotStoreDeps): NativeSnapshotStore {
  async function readLegacyForRecovery(): Promise<NativeRecoverySnapshot | null> {
    const raw = await asyncStorage.getItem(DATA_KEY);
    return raw === null ? null : { raw, source: 'legacy' };
  }

  if (!fileSystem.documentDirectory) {
    return {
      getItem: (key) => asyncStorage.getItem(key),
      setItem: (key, value) => asyncStorage.setItem(key, value),
      removeItem: (key) => asyncStorage.removeItem(key),
      readForRecovery: readLegacyForRecovery,
    };
  }

  const directory = `${fileSystem.documentDirectory}health-compass-store/`;
  const temporary = `${directory}snapshot.tmp.json`;
  const slotUri = (slot: Slot) => `${directory}snapshot-${slot}.json`;
  const byteLength = (value: string) => new TextEncoder().encode(value).byteLength;

  // Keep reads and writes in order so a later commit cannot reuse a slot during a read.
  let queue = Promise.resolve();
  function run<T>(operation: () => Promise<T>): Promise<T> {
    const pending = queue.then(operation);
    queue = pending.then(() => undefined, () => undefined);
    return pending;
  }

  async function readPointer(): Promise<SnapshotPointer | null> {
    const raw = await asyncStorage.getItem(POINTER_KEY);
    return raw === null ? null : parsePointer(raw);
  }

  async function readSlot(slot: Slot): Promise<string> {
    try { return await fileSystem.readAsStringAsync(slotUri(slot)); }
    catch { throw new BackupError('integrity', '本机快照文件缺失或无法读取。'); }
  }

  async function verifySlot(value: string, { bytes, sha256 }: SnapshotFingerprint): Promise<void> {
    if ((bytes !== undefined && bytes !== byteLength(value)) || (sha256 !== undefined && sha256 !== await hash(value))) {
      throw new BackupError('integrity', '本机快照文件完整性校验失败。');
    }
  }

  async function readPreviousSlot({ slot, previous }: SnapshotPointer): Promise<string | null> {
    // A missing field comes from older pointers. An explicit null means no prior commit.
    if (previous !== undefined && !isFingerprint(previous)) return null;
    const raw = await readSlot(otherSlot(slot));
    if (previous !== undefined) await verifySlot(raw, previous);
    parseLocalSnapshot(raw);
    return raw;
  }

  return {
    getItem: (key) => run(async () => {
      if (key === TEMP_KEY) {
        return (await fileSystem.getInfoAsync(temporary)).exists ? fileSystem.readAsStringAsync(temporary) : null;
      }
      if (key !== DATA_KEY) return asyncStorage.getItem(key);

      const pointer = await readPointer();
      if (!pointer) return asyncStorage.getItem(DATA_KEY);

      const value = await readSlot(pointer.slot);
      await verifySlot(value, pointer);
      return value;
    }),

    readForRecovery: () => run(async () => {
      let pointer: SnapshotPointer | null = null;
      let raw: string | undefined;
      try {
        pointer = await readPointer();
        if (pointer) {
          raw = await readSlot(pointer.slot);
          await verifySlot(raw, pointer);
          return { raw, source: 'current' };
        }
      } catch (error) {
        const previous = pointer ? await readPreviousSlot(pointer).catch(() => null) : null;
        if (previous !== null) {
          return { raw: previous, source: 'previous-slot', note: '当前快照已损坏，已提取上一次完整保存的版本' };
        }
        const legacy = await readLegacyForRecovery().catch(() => null);
        if (legacy) return legacy;
        if (raw !== undefined) return { raw, source: 'corrupt-raw', note: '已导出原始损坏内容供排查' };
        throw error;
      }
      return readLegacyForRecovery();
    }),

    setItem: (key, value) => run(async () => {
      if (key !== DATA_KEY && key !== TEMP_KEY) return asyncStorage.setItem(key, value);
      if (key === TEMP_KEY) {
        await fileSystem.makeDirectoryAsync(directory, { intermediates: true });
        await fileSystem.writeAsStringAsync(temporary, value);
        return;
      }

      const current = await readPointer();
      const slot = current ? otherSlot(current.slot) : 'a';
      const target = slotUri(slot);
      await fileSystem.makeDirectoryAsync(directory, { intermediates: true });
      await fileSystem.writeAsStringAsync(target, value);
      if (await fileSystem.readAsStringAsync(target) !== value) {
        throw new BackupError('integrity', '本机快照写入校验失败。');
      }

      const sha256 = await hash(value);
      if (!SHA256_HEX.test(sha256)) throw new BackupError('integrity', '本机快照校验值无效。');
      // Replacing this single key commits the new slot. Leave the previous slot intact.
      const previous = current ? { bytes: current.bytes, sha256: current.sha256 } : null;
      await asyncStorage.setItem(POINTER_KEY, JSON.stringify({ v: 1, slot, bytes: byteLength(value), sha256, previous }));
      void asyncStorage.removeItem(DATA_KEY).catch(() => undefined);
    }),

    removeItem: (key) => run(async () => {
      if (key === TEMP_KEY) {
        await fileSystem.deleteAsync(temporary, { idempotent: true });
        return;
      }
      if (key !== DATA_KEY) return asyncStorage.removeItem(key);

      // Remove legacy values before clearing the pointer so they cannot reappear after deletion.
      await asyncStorage.removeItem(DATA_KEY);
      await asyncStorage.removeItem(TEMP_KEY);
      await asyncStorage.removeItem(POINTER_KEY);
      await fileSystem.deleteAsync(directory, { idempotent: true });
    }),
  };
}

export const nativeSnapshotStore = createNativeSnapshotStore({
  asyncStorage: AsyncStorage,
  fileSystem: FileSystem,
  hash: (value) => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, value),
});
