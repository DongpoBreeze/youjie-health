import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import * as backup from '../src/backup';
import * as localStore from '../src/local-store';
import * as mealPhotos from '../src/meal-photos';
import { emptyData } from '../src/types';

const { DATA_KEY } = localStore;
const TEMP_KEY = `${DATA_KEY}.tmp`;
const POINTER_KEY = `${DATA_KEY}.ptr`;
const DOCUMENTS = 'file:///documents/';
const DIRECTORY = `${DOCUMENTS}health-compass-store/`;
const SLOT_A = `${DIRECTORY}snapshot-a.json`;
const SLOT_B = `${DIRECTORY}snapshot-b.json`;
const TEMP_FILE = `${DIRECTORY}snapshot.tmp.json`;
const MIB = 1024 * 1024;

function compile(path: string) {
  return ts.transpileModule(readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
}

function loadModule<T>(code: string, dependencies: Record<string, unknown>): T {
  const module = { exports: {} };
  new Function('require', 'module', 'exports', code)((id: string) => {
    assert.ok(Object.hasOwn(dependencies, id), `Unexpected dependency: ${id}`);
    return dependencies[id];
  }, module, module.exports);
  return module.exports as T;
}

const nativeCode = compile('src/storage-native.ts');
const storageCode = compile('src/storage.ts');
const hash = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');

function snapshotOfSize(bytes: number) {
  const snapshot = { storageVersion: 1, data: emptyData(), drafts: { training: { note: '' } } };
  const remaining = bytes - Buffer.byteLength(JSON.stringify(snapshot));
  snapshot.drafts.training.note = '餐😀'.repeat(Math.floor(remaining / 7)) + 'x'.repeat(remaining % 7);
  return snapshot;
}

function fixture(documentDirectory: string | null = DOCUMENTS) {
  const values = new Map<string, string>();
  const files = new Map<string, Buffer>();
  const directories = new Set<string>();
  function checkRowSize(value: string) {
    if (Buffer.byteLength(value) >= 2 * MIB) throw new Error('Simulated CursorWindow row limit');
  }
  const asyncStorage = {
    async getItem(key: string) {
      const value = values.get(key) ?? null;
      if (value !== null) checkRowSize(value);
      return value;
    },
    async setItem(key: string, value: string) { checkRowSize(value); values.set(key, value); },
    async removeItem(key: string) { values.delete(key); },
    async getAllKeys() { return [...values.keys()]; },
    async multiRemove(keys: string[]) { for (const key of keys) values.delete(key); },
  };
  const fileSystem = {
    documentDirectory,
    async makeDirectoryAsync(uri: string) { directories.add(uri); },
    async getInfoAsync(uri: string) {
      const file = files.get(uri);
      const isDirectory = directories.has(uri);
      if (!file && !isDirectory) return { exists: false as const, uri, isDirectory: false as const };
      return { exists: true as const, uri, size: file?.byteLength ?? 0, modificationTime: 0, isDirectory };
    },
    async readAsStringAsync(uri: string) {
      const bytes = files.get(uri);
      if (!bytes) throw new Error(`File not found: ${uri}`);
      return bytes.toString('utf8');
    },
    async writeAsStringAsync(uri: string, value: string) {
      assert.ok(directories.has(uri.slice(0, uri.lastIndexOf('/') + 1)), 'parent directory should exist');
      files.set(uri, Buffer.from(value, 'utf8'));
    },
    async deleteAsync(uri: string, options?: { idempotent?: boolean }) {
      if (directories.delete(uri)) {
        for (const path of files.keys()) if (path.startsWith(uri)) files.delete(path);
        return;
      }
      if (!files.delete(uri) && !options?.idempotent) throw new Error(`File not found: ${uri}`);
    },
  };
  const dependencies = {
    '@react-native-async-storage/async-storage': asyncStorage,
    'expo-file-system/legacy': fileSystem,
    'expo-crypto': {
      CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
      async digestStringAsync(algorithm: string, value: string) {
        assert.equal(algorithm, 'SHA-256');
        return hash(value);
      },
    },
    './backup': backup,
    './local-store': localStore,
  };
  const native = loadModule<typeof import('../src/storage-native')>(nativeCode, dependencies);
  const open = () => native.createNativeSnapshotStore({ asyncStorage, fileSystem, hash });
  const storage = () => loadModule<typeof import('../src/storage')>(storageCode, {
    ...dependencies,
    'expo-document-picker': {},
    'expo-sharing': {},
    'react-native': { Platform: { OS: 'android' } },
    './storage-native': native,
    './storage-web': {},
    './meal-photos': mealPhotos,
  });
  return { store: open(), open, storage, values, files, directories, fileSystem, asyncStorage };
}

test('3.5 MiB UTF-8 snapshots round-trip byte for byte while SQLite stores only the pointer', async () => {
  const { store, open, values, files } = fixture();
  const raw = JSON.stringify(snapshotOfSize(3.5 * MIB));
  const bytes = Buffer.from(raw, 'utf8');
  assert.equal(bytes.byteLength, 3.5 * MIB);

  await store.setItem(TEMP_KEY, raw);
  assert.deepEqual(files.get(TEMP_FILE), bytes);
  assert.equal(await store.getItem(TEMP_KEY), raw);
  assert.equal(values.size, 0);
  await store.setItem(DATA_KEY, raw);
  await store.removeItem(TEMP_KEY);

  assert.equal(files.has(TEMP_FILE), false);
  assert.equal(await store.getItem(TEMP_KEY), null);
  assert.deepEqual(files.get(SLOT_A), bytes);
  assert.equal(await open().getItem(DATA_KEY), raw);
  assert.deepEqual([...values.keys()], [POINTER_KEY]);
  const pointer = values.get(POINTER_KEY)!;
  assert.ok(Buffer.byteLength(pointer) < 256);
  assert.deepEqual(JSON.parse(pointer), { v: 1, slot: 'a', bytes: bytes.byteLength, sha256: hash(raw), previous: null });
});

test('queued commits alternate slots and retain the previous complete snapshot', async () => {
  const { store, values, files } = fixture();
  await store.setItem(DATA_KEY, 'first');
  assert.equal(JSON.parse(values.get(POINTER_KEY)!).slot, 'a');

  const second = store.setItem(DATA_KEY, 'second');
  const readBetweenCommits = store.getItem(DATA_KEY);
  const third = store.setItem(DATA_KEY, 'third');
  assert.equal(await readBetweenCommits, 'second');
  await Promise.all([second, third]);
  assert.equal(JSON.parse(values.get(POINTER_KEY)!).slot, 'a');
  assert.equal(files.get(SLOT_A)?.toString(), 'third');
  assert.equal(files.get(SLOT_B)?.toString(), 'second');

  await store.setItem(DATA_KEY, 'fourth');
  const pointer = values.get(POINTER_KEY)!;
  assert.equal(JSON.parse(pointer).slot, 'b');
  assert.deepEqual(JSON.parse(pointer).previous, { bytes: 5, sha256: hash('third') });
  assert.ok(Buffer.byteLength(pointer) < 256);
  assert.equal(await store.getItem(DATA_KEY), 'fourth');
  assert.equal(files.get(SLOT_A)?.toString(), 'third');
});

test('an interrupted write to slot B preserves slot A and its pointer across restart', async () => {
  const { store, open, fileSystem, files, values } = fixture();
  await store.setItem(DATA_KEY, '完整的第一份快照😀');
  const pointer = values.get(POINTER_KEY);
  const write = fileSystem.writeAsStringAsync;
  fileSystem.writeAsStringAsync = async (uri, value) => {
    assert.equal(uri, SLOT_B);
    await write(uri, value.slice(0, 4));
    throw new Error('simulated interruption');
  };

  await assert.rejects(store.setItem(DATA_KEY, 'partial snapshot'), /simulated interruption/);
  assert.equal(files.get(SLOT_B)?.toString(), 'part');
  assert.equal(values.get(POINTER_KEY), pointer);
  assert.equal(await open().getItem(DATA_KEY), '完整的第一份快照😀');

  fileSystem.writeAsStringAsync = write;
  await store.setItem(DATA_KEY, 'retry');
  assert.equal(await open().getItem(DATA_KEY), 'retry');
});

test('a file write that reports success still needs to pass read-back verification', async () => {
  const { store, open, fileSystem, values } = fixture();
  await store.setItem(DATA_KEY, 'previous');
  const pointer = values.get(POINTER_KEY);
  const write = fileSystem.writeAsStringAsync;
  fileSystem.writeAsStringAsync = (uri, value) => write(uri, value.slice(0, -1));

  await assert.rejects(store.setItem(DATA_KEY, 'next'), { code: 'integrity', message: /写入校验失败/ });
  assert.equal(values.get(POINTER_KEY), pointer);
  assert.equal(await open().getItem(DATA_KEY), 'previous');
});

test('legacy data survives a pointer update failure and migrates on the next successful save', async () => {
  const { store, open, asyncStorage, files, values } = fixture();
  const legacy = JSON.stringify(snapshotOfSize(1.75 * MIB));
  values.set(DATA_KEY, legacy);

  assert.equal(await store.getItem(DATA_KEY), legacy);
  assert.deepEqual([...values.keys()], [DATA_KEY]);
  assert.equal(files.size, 0);
  const setItem = asyncStorage.setItem;
  asyncStorage.setItem = async (key) => {
    assert.equal(key, POINTER_KEY);
    throw new Error('pointer write failed');
  };
  await assert.rejects(store.setItem(DATA_KEY, legacy), /pointer write failed/);
  assert.equal(await open().getItem(DATA_KEY), legacy);

  asyncStorage.setItem = setItem;
  await store.setItem(DATA_KEY, legacy);
  assert.equal(JSON.parse(values.get(POINTER_KEY)!).slot, 'a');
  assert.equal(values.has(DATA_KEY), false);
  assert.equal(await open().getItem(DATA_KEY), legacy);
});

test('legacy cleanup failure leaves the newly committed snapshot readable', async () => {
  const { store, asyncStorage, values } = fixture();
  values.set(DATA_KEY, 'legacy');
  asyncStorage.removeItem = async () => { throw new Error('legacy cleanup unavailable'); };

  await store.setItem(DATA_KEY, 'new');
  assert.equal(await store.getItem(DATA_KEY), 'new');
  assert.equal(values.get(DATA_KEY), 'legacy');
});

test('same-size tampering and a missing active slot raise an integrity error', async () => {
  const { store, values, files } = fixture();
  await store.setItem(DATA_KEY, 'old copy');
  await store.setItem(DATA_KEY, 'new copy');
  values.set(DATA_KEY, 'legacy copy');
  files.set(SLOT_B, Buffer.from('bad copy'));
  await assert.rejects(store.getItem(DATA_KEY), { code: 'integrity', message: /完整性校验失败/ });

  files.delete(SLOT_B);
  await assert.rejects(store.getItem(DATA_KEY), { code: 'integrity', message: /文件缺失/ });
  assert.equal(files.get(SLOT_A)?.toString(), 'old copy');
});

test('a pointer with no hash is readable, while a malformed pointer raises an integrity error', async () => {
  const { store, files, values } = fixture();
  files.set(SLOT_A, Buffer.from('snapshot'));
  values.set(POINTER_KEY, JSON.stringify({ v: 1, slot: 'a' }));
  assert.equal(await store.getItem(DATA_KEY), 'snapshot');

  values.set(POINTER_KEY, JSON.stringify({ v: 1, slot: '../legacy' }));
  await assert.rejects(store.getItem(DATA_KEY), { code: 'integrity', message: /指针损坏/ });
});

test('removing the data key clears both slots, the temporary file and legacy keys', async () => {
  const { store, open, files, directories, values } = fixture();
  await store.setItem(DATA_KEY, 'first');
  await store.setItem(DATA_KEY, 'second');
  await store.setItem(TEMP_KEY, 'temporary');
  values.set(DATA_KEY, 'legacy data');
  values.set(TEMP_KEY, 'legacy temporary data');
  values.set('unrelated-key', 'keep');
  assert.deepEqual([...files.keys()], [SLOT_A, SLOT_B, TEMP_FILE]);

  await store.removeItem(DATA_KEY);
  await store.removeItem(DATA_KEY);
  assert.equal(directories.has(DIRECTORY), false);
  assert.equal(files.size, 0);
  assert.deepEqual([...values], [['unrelated-key', 'keep']]);
  assert.equal(await open().getItem(DATA_KEY), null);
});

test('an interruption during file deletion leaves the pointer removed and allows retrying clear', async () => {
  const { store, open, storage, files, fileSystem, values } = fixture();
  await store.setItem(DATA_KEY, 'first');
  await store.setItem(DATA_KEY, 'second');
  await store.setItem(TEMP_KEY, 'temporary');
  values.set(DATA_KEY, 'legacy');
  const remove = fileSystem.deleteAsync;
  fileSystem.deleteAsync = async (uri) => {
    assert.equal(uri, DIRECTORY);
    assert.equal(values.has(POINTER_KEY), false);
    assert.equal(values.has(DATA_KEY), false);
    assert.deepEqual([...files.keys()], [SLOT_A, SLOT_B, TEMP_FILE]);
    throw new Error('simulated interruption');
  };

  await assert.rejects(store.removeItem(DATA_KEY), /simulated interruption/);
  assert.equal(await open().getItem(DATA_KEY), null);
  assert.deepEqual(await storage().readRawSnapshotForRecovery(), { raw: null, byteLength: 0, key: DATA_KEY });

  fileSystem.deleteAsync = remove;
  await store.removeItem(DATA_KEY);
  assert.equal(files.size, 0);
});

test('without a document directory the snapshot store delegates to AsyncStorage', async () => {
  const { store, storage, values, files } = fixture(null);
  await store.setItem(TEMP_KEY, 'temporary');
  assert.equal(values.get(TEMP_KEY), 'temporary');
  await store.removeItem(TEMP_KEY);

  const appStorage = storage();
  await appStorage.saveDraft('training', { note: 'fallback' });
  assert.ok(values.has(DATA_KEY));
  assert.deepEqual(await appStorage.loadDraft('training'), { note: 'fallback' });
  assert.equal((await appStorage.readRawSnapshotForRecovery()).source, 'legacy');
  await appStorage.clearData();
  assert.equal(await store.getItem(DATA_KEY), null);
  assert.equal(values.size, 0);
  assert.equal(files.size, 0);
});

test('native repository, raw recovery and clearData use the file-backed store', async () => {
  const { storage, files, directories, values } = fixture();
  const appStorage = storage();
  const snapshot = snapshotOfSize(3.5 * MIB);
  await appStorage.saveDraft('training', snapshot.drafts.training);
  assert.deepEqual(await appStorage.loadDraft('training'), snapshot.drafts.training);
  const recovery = await appStorage.readRawSnapshotForRecovery();
  assert.equal(recovery.key, DATA_KEY);
  assert.equal(recovery.byteLength, 3.5 * MIB);
  assert.equal(recovery.raw, files.get(SLOT_A)?.toString());
  assert.equal(recovery.source, 'current');
  assert.equal(appStorage.consumeStorageWarning(), undefined);
  assert.equal(values.has(TEMP_KEY), false);
  assert.equal(files.has(TEMP_FILE), false);

  await appStorage.saveDraft('training', { note: 'second' });
  assert.deepEqual([...files.keys()], [SLOT_A, SLOT_B]);
  await appStorage.clearData();
  assert.equal(directories.has(DIRECTORY), false);
  assert.equal(files.size, 0);
  assert.equal(values.size, 0);
  assert.deepEqual(await appStorage.readRawSnapshotForRecovery(), { raw: null, byteLength: 0, key: DATA_KEY });
});

test('normal reads reject a truncated current slot while recovery exports the previous committed snapshot', async () => {
  const { store, storage, files, values } = fixture();
  const appStorage = storage();
  await appStorage.saveDraft('training', { note: '上一次完整保存😀' });
  await appStorage.saveDraft('training', { note: '当前保存' });
  const pointer = values.get(POINTER_KEY);
  const previous = files.get(SLOT_A)!.toString('utf8');
  const truncated = files.get(SLOT_B)!.subarray(0, 50);
  files.set(SLOT_B, truncated);
  values.set(DATA_KEY, JSON.stringify(emptyData()));

  await assert.rejects(store.getItem(DATA_KEY), { code: 'integrity' });
  await assert.rejects(appStorage.loadData(), { code: 'integrity' });
  assert.deepEqual(await appStorage.readRawSnapshotForRecovery(), {
    raw: previous,
    byteLength: Buffer.byteLength(previous),
    key: DATA_KEY,
    source: 'previous-slot',
    note: '当前快照已损坏，已提取上一次完整保存的版本',
  });
  assert.equal(values.get(POINTER_KEY), pointer);
  assert.deepEqual(files.get(SLOT_B), truncated);
  await assert.rejects(appStorage.loadData(), { code: 'integrity' });
});

test('recovery can validate the alternate slot from an older pointer without its checksum', async () => {
  const { store, storage, files, values } = fixture();
  const previous = JSON.stringify(snapshotOfSize(1024));
  await store.setItem(DATA_KEY, JSON.stringify(emptyData()));
  await store.setItem(DATA_KEY, previous);
  await store.setItem(DATA_KEY, JSON.stringify(snapshotOfSize(2048)));
  const pointer = JSON.parse(values.get(POINTER_KEY)!);
  delete pointer.previous;
  values.set(POINTER_KEY, JSON.stringify(pointer));
  files.delete(SLOT_A);

  const recovered = await storage().readRawSnapshotForRecovery();
  assert.equal(recovered.raw, previous);
  assert.equal(recovered.source, 'previous-slot');
});

test('recovery prefers the legacy value over corrupt raw if the other slot contains an uncommitted write', async () => {
  const { store, storage, files, values, asyncStorage } = fixture();
  await store.setItem(DATA_KEY, JSON.stringify(snapshotOfSize(1024)));
  await store.setItem(DATA_KEY, JSON.stringify(snapshotOfSize(2048)));
  const uncommitted = JSON.stringify({ ...snapshotOfSize(1024), drafts: { training: { note: 'interrupted' } } });
  asyncStorage.setItem = async () => { throw new Error('pointer update failed'); };
  await assert.rejects(store.setItem(DATA_KEY, uncommitted), /pointer update failed/);
  assert.equal(files.get(SLOT_A)!.toString(), uncommitted);
  const corrupt = '{"原文😀":"截断\n';
  files.set(SLOT_B, Buffer.from(corrupt));
  const legacy = JSON.stringify(emptyData());
  values.set(DATA_KEY, legacy);
  const appStorage = storage();
  assert.deepEqual(await appStorage.readRawSnapshotForRecovery(), {
    raw: legacy, byteLength: Buffer.byteLength(legacy), key: DATA_KEY, source: 'legacy',
  });

  values.set(DATA_KEY, 'x'.repeat(2 * MIB));
  assert.deepEqual(await appStorage.readRawSnapshotForRecovery(), {
    raw: corrupt,
    byteLength: Buffer.byteLength(corrupt),
    key: DATA_KEY,
    source: 'corrupt-raw',
    note: '已导出原始损坏内容供排查',
  });
});

test('native raw recovery preserves the read error when no file or legacy value can be exported', async () => {
  const { store, storage, files, values } = fixture();
  await store.setItem(DATA_KEY, 'current');
  files.delete(SLOT_A);
  const appStorage = storage();
  const legacy = '{"旧版":"原始数据😀"';
  values.set(DATA_KEY, legacy);

  await assert.rejects(appStorage.loadData(), { code: 'integrity' });
  assert.deepEqual(await appStorage.readRawSnapshotForRecovery(), {
    raw: legacy, byteLength: Buffer.byteLength(legacy), key: DATA_KEY, source: 'legacy',
  });
  values.delete(DATA_KEY);
  await assert.rejects(appStorage.readRawSnapshotForRecovery(), { code: 'integrity' });
});
