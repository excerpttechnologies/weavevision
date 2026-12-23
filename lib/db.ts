import fs from "node:fs/promises";
import path from "node:path";

export type StudioDoc = {
  id: string;
  kind: string;
  [key: string]: unknown;
};

const DATA_DIR = path.join(process.cwd(), ".data");
const DB_FILE = path.join(DATA_DIR, "db.json");
const LOCK_FILE = path.join(DATA_DIR, "db.lock");
const LOCK_STALE_MS = 15_000;
const LOCK_TIMEOUT_MS = 20_000;

type MongoState = {
  conn: Promise<unknown> | null;
  model: unknown;
};

const globalForMongo = globalThis as unknown as { __wovenMongo?: MongoState };
const mongoState: MongoState = (globalForMongo.__wovenMongo ??= { conn: null, model: null });

function hasMongo(): boolean {
  return Boolean(process.env.MONGODB_URI?.trim());
}

type MongooseModel = {
  find: (filter: Record<string, unknown>) => { lean: () => Promise<StudioDoc[]> };
  findOne: (filter: Record<string, unknown>) => { lean: () => Promise<StudioDoc | null> };
  updateOne: (
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
    options: Record<string, unknown>,
  ) => Promise<unknown>;
  deleteOne: (filter: Record<string, unknown>) => Promise<unknown>;
  deleteMany: (filter: Record<string, unknown>) => Promise<unknown>;
};

async function getMongoModel(): Promise<MongooseModel> {
  if (mongoState.model) return mongoState.model as MongooseModel;

  const mongoose = (await import("mongoose")).default;
  if (!mongoState.conn) {
    mongoState.conn = mongoose.connect(process.env.MONGODB_URI as string, {
      serverSelectionTimeoutMS: 10_000,
      maxPoolSize: 5,
    });
  }
  await mongoState.conn;

  const model =
    mongoose.models.StudioDoc ??
    mongoose.model(
      "StudioDoc",
      new mongoose.Schema(
        {
          id: { type: String, required: true, unique: true, index: true },
          kind: { type: String, required: true, index: true },
        },
        { strict: false, versionKey: false, timestamps: false, collection: "studio_docs" },
      ),
    );
  mongoState.model = model;
  return model as unknown as MongooseModel;
}

/*
 * Local JSON mode is shared by the Next.js server and the bulk queue worker, so
 * every read goes to disk and every write takes a short cross-process file lock.
 * A stale cache or unlocked read-modify-write would let the two processes
 * overwrite each other's records.
 */

async function readJson(): Promise<StudioDoc[]> {
  try {
    const raw = await fs.readFile(DB_FILE, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as StudioDoc[]) : [];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

async function writeJson(docs: StudioDoc[]): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const temp = `${DB_FILE}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(temp, JSON.stringify(docs, null, 2), "utf8");
  // On Windows, replacing a file that another process is reading can fail with
  // EPERM/EBUSY for a moment. Retry before giving up.
  for (let attempt = 0; ; attempt += 1) {
    try {
      await fs.rename(temp, DB_FILE);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      const retryable = code === "EPERM" || code === "EBUSY" || code === "EACCES";
      if (!retryable || attempt >= 8) {
        await fs.rm(temp, { force: true }).catch(() => undefined);
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 25 + attempt * 25));
    }
  }
}

async function acquireLock(): Promise<void> {
  const startedAt = Date.now();
  await fs.mkdir(DATA_DIR, { recursive: true });
  for (;;) {
    try {
      const handle = await fs.open(LOCK_FILE, "wx");
      await handle.writeFile(`${process.pid} ${Date.now()}`);
      await handle.close();
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      try {
        const stat = await fs.stat(LOCK_FILE);
        if (Date.now() - stat.mtimeMs > LOCK_STALE_MS) {
          await fs.rm(LOCK_FILE, { force: true });
          continue;
        }
      } catch {
        // The lock was released between the open and the stat call. Try again.
      }
      if (Date.now() - startedAt > LOCK_TIMEOUT_MS) {
        throw new Error("The local database is busy. Try again.");
      }
      await new Promise((resolve) => setTimeout(resolve, 15 + Math.floor(Math.random() * 25)));
    }
  }
}

let writeChain: Promise<unknown> = Promise.resolve();

/** Queue local writes in this process and lock the file across processes. */
function withLocalWrite<T>(task: () => Promise<T>): Promise<T> {
  const run = writeChain.then(task, task);
  writeChain = run.catch(() => undefined);
  return run;
}

async function mutateJson<T>(mutate: (docs: StudioDoc[]) => { docs: StudioDoc[]; result: T }): Promise<T> {
  return withLocalWrite(async () => {
    await acquireLock();
    try {
      const current = await readJson();
      const { docs, result } = mutate(current);
      await writeJson(docs);
      return result;
    } finally {
      await fs.rm(LOCK_FILE, { force: true }).catch(() => undefined);
    }
  });
}

export async function listDocs(kind: string): Promise<StudioDoc[]> {
  if (hasMongo()) {
    const model = await getMongoModel();
    return model.find({ kind }).lean();
  }
  const docs = await readJson();
  return docs.filter((doc) => doc.kind === kind);
}

export async function getDoc(id: string): Promise<StudioDoc | null> {
  if (hasMongo()) {
    const model = await getMongoModel();
    return model.findOne({ id }).lean();
  }
  const docs = await readJson();
  return docs.find((doc) => doc.id === id) ?? null;
}

export async function putDoc(doc: StudioDoc): Promise<StudioDoc> {
  if (hasMongo()) {
    const model = await getMongoModel();
    await model.updateOne({ id: doc.id }, { $set: doc }, { upsert: true });
    return doc;
  }
  return mutateJson((docs) => {
    const index = docs.findIndex((item) => item.id === doc.id);
    const next = index >= 0 ? docs.map((item, i) => (i === index ? doc : item)) : [doc, ...docs];
    return { docs: next, result: doc };
  });
}

export async function deleteDoc(id: string): Promise<void> {
  if (hasMongo()) {
    const model = await getMongoModel();
    await model.deleteOne({ id });
    return;
  }
  await mutateJson((docs) => ({ docs: docs.filter((doc) => doc.id !== id), result: undefined }));
}

export async function deleteDocs(kind: string): Promise<void> {
  if (hasMongo()) {
    const model = await getMongoModel();
    await model.deleteMany({ kind });
    return;
  }
  await mutateJson((docs) => ({ docs: docs.filter((doc) => doc.kind !== kind), result: undefined }));
}

export function databaseMode(): "mongodb" | "local-json" {
  return hasMongo() ? "mongodb" : "local-json";
}
