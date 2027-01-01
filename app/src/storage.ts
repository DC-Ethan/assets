import { isEnvelope } from "./domain/io.ts";
import { migrateDoc, needsMigration } from "./domain/plan.ts";
import { IDB_BACKUP_KEY, IDB_DUAL_BACKUP_KEY, IDB_PROCEEDS_BACKUP_KEY, IDB_SYNC_BACKUP_KEY, IDB_SYNC_REMOTE_BACKUP_KEY, IDB_YEAR_START_BACKUP_KEY, STORAGE_BACKUP_KEY, STORAGE_DOC_KEY, STORAGE_DUAL_BACKUP_KEY, STORAGE_META_KEY, STORAGE_PROCEEDS_BACKUP_KEY, STORAGE_SYNC_BACKUP_KEY, STORAGE_SYNC_REMOTE_BACKUP_KEY, STORAGE_YEAR_START_BACKUP_KEY, type Doc, type Envelope, type Meta } from "./domain/types.ts";
import { idbGet, idbSet } from "./idb.ts";

export async function loadEnvelope(): Promise<Envelope | null> {
  let fromDb: Envelope | null = null;
  let fromLocal: Envelope | null = null;
  try {
    const stored = await idbGet<unknown>("doc");
    if (isEnvelope(stored)) fromDb = stored;
  } catch {
    fromDb = null;
  }
  try {
    const raw = localStorage.getItem(STORAGE_DOC_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (isEnvelope(parsed)) fromLocal = parsed;
    }
  } catch {
    fromLocal = null;
  }
  if (fromDb && fromLocal) {
    const newer = fromDb.savedAt >= fromLocal.savedAt ? fromDb : fromLocal;
    const older = newer === fromDb ? fromLocal : fromDb;
    if (!(newer.editedAt && newer.editedAt > 0) && older.editedAt && older.editedAt > 0) {
      return { ...newer, editedAt: older.editedAt };
    }
    return newer;
  }
  return fromDb ?? fromLocal;
}

let saveChain: Promise<void> = Promise.resolve();

export function saveEnvelope(doc: Doc, editedAt?: number): Promise<number> {
  const savedAt = Date.now();
  const envelope: Envelope = editedAt && editedAt > 0 ? { doc, savedAt, editedAt } : { doc, savedAt };
  const run = saveChain.then(async () => {
    let dbOk = false;
    try {
      await idbSet("doc", envelope);
      dbOk = true;
    } catch {
      dbOk = false;
    }
    try {
      localStorage.setItem(STORAGE_DOC_KEY, JSON.stringify(envelope));
    } catch (error) {
      if (!dbOk) throw error instanceof Error ? error : new Error("无法写入本机存储");
    }
  });
  saveChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run.then(() => savedAt);
}

async function writeBackup(storageKey: string, idbKey: string, envelope: Envelope): Promise<void> {
  let localOk = false;
  try {
    localStorage.setItem(storageKey, JSON.stringify(envelope));
    localOk = true;
  } catch {
    localOk = false;
  }
  let dbOk = false;
  try {
    await idbSet(idbKey, envelope);
    dbOk = true;
  } catch {
    dbOk = false;
  }
  if (!localOk && !dbOk) throw new Error("无法写入本机备份");
}

/** Point-in-time local copy taken before a sync overwrites this device or the private repo. */
export async function saveSyncBackup(envelope: Envelope, replacedRemote?: Envelope): Promise<void> {
  await writeBackup(STORAGE_SYNC_BACKUP_KEY, IDB_SYNC_BACKUP_KEY, envelope);
  if (replacedRemote) await writeBackup(STORAGE_SYNC_REMOTE_BACKUP_KEY, IDB_SYNC_REMOTE_BACKUP_KEY, replacedRemote);
}

export async function loadMeta(): Promise<Meta> {
  try {
    const raw = localStorage.getItem(STORAGE_META_KEY);
    if (raw) return JSON.parse(raw) as Meta;
  } catch {
    /* fall through to IndexedDB */
  }
  try {
    return (await idbGet<Meta>("meta")) ?? {};
  } catch {
    return {};
  }
}

export async function saveMeta(meta: Meta): Promise<void> {
  try {
    localStorage.setItem(STORAGE_META_KEY, JSON.stringify(meta));
  } catch {
    /* the database mirror still counts */
  }
  try {
    await idbSet("meta", meta);
  } catch {
    /* meta is optional */
  }
}

/** Keep the first book from before a dual settlement. Later settlements must not overwrite it. */
export async function savePreDualSettleBackup(envelope: Envelope): Promise<void> {
  let idbHas = false;
  try {
    idbHas = (await idbGet(IDB_DUAL_BACKUP_KEY)) != null;
  } catch {
    idbHas = false;
  }
  let localHas = false;
  try {
    localHas = localStorage.getItem(STORAGE_DUAL_BACKUP_KEY) != null;
  } catch {
    localHas = false;
  }
  if (idbHas || localHas) return;
  try {
    localStorage.setItem(STORAGE_DUAL_BACKUP_KEY, JSON.stringify(envelope));
  } catch {
    /* quota: the database copy below may still land */
  }
  try {
    await idbSet(IDB_DUAL_BACKUP_KEY, envelope);
  } catch {
    /* the localStorage copy is the fallback */
  }
}

/** Keep the first book from before a proceeds name or platform rewrite. Later passes must not overwrite it. */
export async function savePreProceedsLabelBackup(envelope: Envelope): Promise<void> {
  let idbHas = false;
  try {
    idbHas = (await idbGet(IDB_PROCEEDS_BACKUP_KEY)) != null;
  } catch {
    idbHas = false;
  }
  let localHas = false;
  try {
    localHas = localStorage.getItem(STORAGE_PROCEEDS_BACKUP_KEY) != null;
  } catch {
    localHas = false;
  }
  if (idbHas || localHas) return;
  try {
    localStorage.setItem(STORAGE_PROCEEDS_BACKUP_KEY, JSON.stringify(envelope));
  } catch {
    /* quota: the database copy below may still land */
  }
  try {
    await idbSet(IDB_PROCEEDS_BACKUP_KEY, envelope);
  } catch {
    /* the localStorage copy is the fallback */
  }
}

/** Keep the first book from before the 2027 year-start fill. Later opens must not overwrite it. */
export async function savePreYearStartBackup(envelope: Envelope): Promise<void> {
  let idbHas = false;
  try {
    idbHas = (await idbGet(IDB_YEAR_START_BACKUP_KEY)) != null;
  } catch {
    idbHas = false;
  }
  let localHas = false;
  try {
    localHas = localStorage.getItem(STORAGE_YEAR_START_BACKUP_KEY) != null;
  } catch {
    localHas = false;
  }
  if (idbHas || localHas) return;
  try {
    localStorage.setItem(STORAGE_YEAR_START_BACKUP_KEY, JSON.stringify(envelope));
  } catch {
    /* quota: the database copy below may still land */
  }
  try {
    await idbSet(IDB_YEAR_START_BACKUP_KEY, envelope);
  } catch {
    /* the localStorage copy is the fallback */
  }
}

/** Keep the first pre-v3 envelope. Later opens must not overwrite that backup. */
export async function savePreMigrationBackup(envelope: Envelope): Promise<void> {
  let idbHas = false;
  try {
    idbHas = (await idbGet(IDB_BACKUP_KEY)) != null;
  } catch {
    idbHas = false;
  }
  let localHas = false;
  try {
    localHas = localStorage.getItem(STORAGE_BACKUP_KEY) != null;
  } catch {
    localHas = false;
  }
  if (idbHas || localHas) return;
  try {
    localStorage.setItem(STORAGE_BACKUP_KEY, JSON.stringify(envelope));
  } catch {
    /* quota: the database copy below may still land */
  }
  try {
    await idbSet(IDB_BACKUP_KEY, envelope);
  } catch {
    /* the localStorage copy is the fallback */
  }
}

export async function loadMigrated(): Promise<Doc | null> {
  const envelope = await loadEnvelope();
  if (!envelope) return null;
  if (needsMigration(envelope.doc)) await savePreMigrationBackup(envelope);
  return migrateDoc(envelope.doc);
}
