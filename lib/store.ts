import crypto from "node:crypto";
import { deleteDoc, getDoc, listDocs, putDoc, type StudioDoc } from "./db";
import { USD_TO_INR as DEFAULT_USD_TO_INR } from "./pricing-config";
import { findDefaultTemplateId, seedTemplateRecords } from "./templates";
import type {
  AppSettings,
  BulkJobRecord,
  CatalogProductRecord,
  CustomModelRecord,
  GenerationRecord,
  TemplateRecord,
} from "./types";

let seedPromise: Promise<void> | null = null;

export async function ensureSeeded(): Promise<void> {
  seedPromise ??= (async () => {
    const templates = await listDocs("template");
    if (templates.length === 0) {
      for (const template of seedTemplateRecords()) {
        await putDoc(template as unknown as StudioDoc);
      }
      return;
    }
    if (!templates.some((template) => template.isDefault)) {
      const id = findDefaultTemplateId(templates as unknown as TemplateRecord[]);
      const target = templates.find((template) => template.id === id);
      if (target) {
        await putDoc({ ...target, isDefault: true, updatedAt: new Date().toISOString() });
      }
    }
  })().catch((error) => {
    seedPromise = null;
    throw error;
  });
  return seedPromise;
}

export async function listTemplates(includeDisabled = true): Promise<TemplateRecord[]> {
  await ensureSeeded();
  const templates = (await listDocs("template")) as unknown as TemplateRecord[];
  const filtered = includeDisabled ? templates : templates.filter((template) => template.enabled);
  return filtered.sort((a, b) => {
    if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
    if (a.isSystem !== b.isSystem) return a.isSystem ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

export async function getTemplate(id: string): Promise<TemplateRecord | null> {
  await ensureSeeded();
  const doc = await getDoc(id);
  return doc?.kind === "template" ? (doc as unknown as TemplateRecord) : null;
}

export async function saveTemplate(template: TemplateRecord): Promise<TemplateRecord> {
  if (template.isDefault) {
    const templates = await listTemplates();
    await Promise.all(
      templates
        .filter((item) => item.id !== template.id && item.isDefault)
        .map((item) =>
          putDoc({ ...item, isDefault: false, updatedAt: new Date().toISOString() } as unknown as StudioDoc),
        ),
    );
  }
  await putDoc(template as unknown as StudioDoc);
  return template;
}

export async function deleteTemplate(id: string): Promise<void> {
  const template = await getTemplate(id);
  if (!template) return;
  await deleteDoc(id);
  if (template.isDefault) {
    const remaining = await listTemplates(false);
    const next = remaining.find((item) => item.isSystem) ?? remaining[0];
    if (next) await saveTemplate({ ...next, isDefault: true, updatedAt: new Date().toISOString() });
  }
}

export async function restoreDefaultTemplates(): Promise<void> {
  const existing = await listTemplates();
  const seeds = seedTemplateRecords();
  for (const seed of seeds) {
    const current = existing.find((template) => template.id === seed.id);
    if (current?.isSystem) {
      await putDoc({
        ...seed,
        isDefault: current.isDefault,
        enabled: current.enabled,
        createdAt: current.createdAt,
        updatedAt: new Date().toISOString(),
      } as unknown as StudioDoc);
    } else if (!current) {
      await putDoc(seed as unknown as StudioDoc);
    }
  }
}

export async function listGenerations(userId: string): Promise<GenerationRecord[]> {
  const docs = await listDocs("generation");
  return (docs as unknown as GenerationRecord[])
    .filter((doc) => doc.userId === userId)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export async function getGeneration(id: string, userId: string): Promise<GenerationRecord | null> {
  const doc = await getDoc(id);
  if (!doc || doc.kind !== "generation" || doc.userId !== userId) return null;
  return doc as unknown as GenerationRecord;
}

export async function findGenerationByRequestId(
  requestId: string,
  userId: string,
): Promise<GenerationRecord | null> {
  const docs = await listDocs("generation");
  const found = (docs as unknown as GenerationRecord[]).find(
    (doc) => doc.requestId === requestId && doc.userId === userId,
  );
  return found ?? null;
}

export async function saveGeneration(record: GenerationRecord): Promise<GenerationRecord> {
  await putDoc(record as unknown as StudioDoc);
  return record;
}

export async function removeGeneration(record: GenerationRecord): Promise<void> {
  await deleteDoc(record.id);
}

export async function getSettings(userId: string): Promise<AppSettings> {
  const docs = await listDocs("settings");
  const found = (docs as unknown as AppSettings[]).find((doc) => doc.userId === userId);
  if (found) {
    const templates = await listTemplates(false);
    const fallback = findDefaultTemplateId(templates);
    return {
      ...found,
      dailyLimitUsd: Number(found.dailyLimitUsd ?? 5),
      monthlyLimitUsd: Number(found.monthlyLimitUsd ?? 50),
      usdToInr: Number(found.usdToInr ?? DEFAULT_USD_TO_INR),
      defaultTemplateId: found.defaultTemplateId || fallback,
      requireManualReview: found.requireManualReview !== false,
    };
  }
  const templates = await listTemplates(false);
  return {
    id: `settings-${userId}`,
    kind: "settings",
    userId,
    dailyLimitUsd: Number(process.env.DEFAULT_DAILY_LIMIT_USD ?? 5),
    monthlyLimitUsd: Number(process.env.DEFAULT_MONTHLY_LIMIT_USD ?? 50),
    usdToInr: Number(process.env.USD_TO_INR ?? DEFAULT_USD_TO_INR),
    defaultTemplateId: findDefaultTemplateId(templates),
    requireManualReview: true,
    updatedAt: new Date().toISOString(),
  };
}

export async function saveSettings(
  userId: string,
  patch: Partial<AppSettings>,
): Promise<AppSettings> {
  const current = await getSettings(userId);
  const next: AppSettings = {
    ...current,
    ...patch,
    id: current.id,
    kind: "settings",
    userId,
    updatedAt: new Date().toISOString(),
  };
  await putDoc(next as unknown as StudioDoc);
  return next;
}

export async function listCustomModels(): Promise<CustomModelRecord[]> {
  const docs = await listDocs("model");
  return (docs as unknown as CustomModelRecord[]).sort((a, b) =>
    a.createdAt < b.createdAt ? 1 : -1,
  );
}

export async function createCustomModel(input: {
  name: string;
  group: string;
  description: string;
  prompt: string;
}): Promise<CustomModelRecord> {
  const record: CustomModelRecord = {
    id: `custom-${crypto.randomUUID()}`,
    kind: "model",
    ...input,
    createdAt: new Date().toISOString(),
  };
  await putDoc(record as unknown as StudioDoc);
  return record;
}

export async function removeCustomModel(id: string): Promise<void> {
  const doc = await getDoc(id);
  if (doc?.kind === "model") await deleteDoc(id);
}

export async function listBulkJobs(userId: string): Promise<BulkJobRecord[]> {
  const docs = await listDocs("bulk-job");
  return (docs as unknown as BulkJobRecord[])
    .filter((doc) => doc.userId === userId)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export async function getBulkJob(id: string, userId: string): Promise<BulkJobRecord | null> {
  const doc = await getDoc(id);
  if (!doc || doc.kind !== "bulk-job" || doc.userId !== userId) return null;
  return doc as unknown as BulkJobRecord;
}

/** All bulk jobs across users (worker crash recovery). */
export async function listAllBulkJobs(): Promise<BulkJobRecord[]> {
  const docs = await listDocs("bulk-job");
  return docs as unknown as BulkJobRecord[];
}

/** Worker-side lookup: the queue job only carries the job id. */
export async function getBulkJobById(id: string): Promise<BulkJobRecord | null> {
  const doc = await getDoc(id);
  if (!doc || doc.kind !== "bulk-job") return null;
  return doc as unknown as BulkJobRecord;
}

export async function findBulkJobByRequestId(
  requestId: string,
  userId: string,
): Promise<BulkJobRecord | null> {
  const docs = await listDocs("bulk-job");
  const found = (docs as unknown as BulkJobRecord[]).find(
    (doc) => doc.requestId === requestId && doc.userId === userId,
  );
  return found ?? null;
}

export async function saveBulkJob(record: BulkJobRecord): Promise<BulkJobRecord> {
  await putDoc(record as unknown as StudioDoc);
  return record;
}

export function catalogProductId(userId: string, folder: string, productKey: string): string {
  return `catalog-product:${userId}:${folder}:${productKey}`;
}

export async function getCatalogProduct(id: string): Promise<CatalogProductRecord | null> {
  const doc = await getDoc(id);
  if (!doc || doc.kind !== "catalog-product") return null;
  return doc as unknown as CatalogProductRecord;
}

export async function listCatalogProducts(userId: string): Promise<CatalogProductRecord[]> {
  const docs = await listDocs("catalog-product");
  return (docs as unknown as CatalogProductRecord[]).filter((doc) => doc.userId === userId);
}

export async function saveCatalogProduct(
  record: CatalogProductRecord,
): Promise<CatalogProductRecord> {
  await putDoc(record as unknown as StudioDoc);
  return record;
}
