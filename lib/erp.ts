import crypto from "node:crypto";
import type { Db, MongoClient, ObjectId } from "mongodb";
import { ERP_MATCH_CODES } from "./catalog-automation";
import type {
  ErpMatchStatus,
  ErpProductSnapshot,
  ErpPromptContext,
} from "./types";

/**
 * Read-only access to the Woven Essence ERP MongoDB database.
 *
 * This module intentionally never creates, updates, deletes or indexes any ERP
 * document. It uses its own pooled MongoClient so the studio database
 * (MONGODB_URI) and the ERP database (ERP_MONGODB) never share a connection.
 * The connection string is only read on the server and is never returned to
 * callers or logged.
 */

export const ERP_DATABASE_NAME = "grooretailerp1";
export const ERP_BARCODE_COLLECTION = "barcodeLabel";
export const ERP_ITEM_COLLECTION = "item";
export const ERP_ATTRIBUTE_COLLECTION = "attributeaddon";
export const ERP_PRODUCT_GROUP_COLLECTION = "productgroup";

/**
 * Field names checked for the ERP Print Description, in priority order.
 * The live Woven Essence schema stores the printed label text in
 * `printDescription`; newer ERP rows use `description` for the short product
 * description and older/imported rows may only carry `supplierDescription`.
 */
export const ERP_PRINT_DESCRIPTION_FIELDS = [
  "printDescription",
  "description",
  "supplierDescription",
] as const;

/**
 * Explicit allow-list projection. Purchase prices, selling prices, margins,
 * tax/financial data, supplier financial details and customer fields are never
 * requested from the ERP database.
 */
const ERP_BARCODE_PROJECTION = {
  _id: 0,
  barcodeNo: 1,
  printDescription: 1,
  description: 1,
  supplierDescription: 1,
  itemCode: 1,
  itemName: 1,
  itemId: 1,
  designNo: 1,
  p_m_f: 1,
  fma: 1,
  silkMark: 1,
  goodsType: 1,
  colour: 1,
  color: 1,
  status: 1,
  source: 1,
  imageUrl: 1,
  filePath: 1,
  mimeType: 1,
  originalName: 1,
  ecomImages: 1,
  createdAt: 1,
  updatedAt: 1,
} as const;

export class ErpUnavailableError extends Error {
  readonly code = "erp_unavailable";
  constructor(message: string) {
    super(message);
    this.name = "ErpUnavailableError";
  }
}

type ErpGlobalState = {
  client?: MongoClient;
  connecting?: Promise<MongoClient>;
  connectingFor?: string;
  uriFingerprint?: string;
};

const globalForErp = globalThis as unknown as { __wovenErpMongo?: ErpGlobalState };

function state(): ErpGlobalState {
  globalForErp.__wovenErpMongo ??= {};
  return globalForErp.__wovenErpMongo;
}

function fingerprintUri(uri: string): string {
  return crypto.createHash("sha256").update(uri).digest("hex");
}

export function isErpConfigured(): boolean {
  return Boolean(process.env.ERP_MONGODB?.trim());
}

function requireErpUri(): string {
  const uri = process.env.ERP_MONGODB?.trim();
  if (!uri) {
    throw new ErpUnavailableError(
      "ERP_MONGODB is not configured on the server. Add ERP_MONGODB to .env.local (read-only Woven Essence ERP connection, database grooretailerp1), then restart the app and worker.",
    );
  }
  return uri;
}

const ERP_CONNECTION_ERROR =
  "The Woven Essence ERP database could not be reached. Check ERP_MONGODB and that the MongoDB server is running, then try again.";

/** Separate pooled, read-only MongoClient for the ERP database. */
export async function getErpClient(): Promise<MongoClient> {
  const uri = requireErpUri();
  const uriFingerprint = fingerprintUri(uri);
  const current = state();

  if (current.client && current.uriFingerprint === uriFingerprint) {
    return current.client;
  }
  if (current.connecting && current.connectingFor === uriFingerprint) {
    return current.connecting;
  }
  if (current.client && current.uriFingerprint !== uriFingerprint) {
    const stale = current.client;
    current.client = undefined;
    void stale.close().catch(() => undefined);
  }

  const connectPromise = (async () => {
    const { MongoClient } = await import("mongodb");
    const client = new MongoClient(uri, {
      appName: "weavevision-erp-readonly",
      maxPoolSize: 5,
      minPoolSize: 0,
      serverSelectionTimeoutMS: 8_000,
      connectTimeoutMS: 8_000,
      retryWrites: false,
    });
    try {
      await client.connect();
      await client.db(ERP_DATABASE_NAME).command({ ping: 1 });
      return client;
    } catch {
      await client.close().catch(() => undefined);
      throw new ErpUnavailableError(ERP_CONNECTION_ERROR);
    }
  })();

  current.connecting = connectPromise;
  current.connectingFor = uriFingerprint;
  try {
    const client = await connectPromise;
    current.client = client;
    current.uriFingerprint = uriFingerprint;
    return client;
  } catch (error) {
    if (error instanceof ErpUnavailableError) throw error;
    throw new ErpUnavailableError(ERP_CONNECTION_ERROR);
  } finally {
    if (current.connecting === connectPromise) {
      current.connecting = undefined;
      current.connectingFor = undefined;
    }
  }
}

/** The ERP database handle (always grooretailerp1). */
export async function getErpDb(): Promise<Db> {
  const client = await getErpClient();
  return client.db(ERP_DATABASE_NAME);
}

/** Closes the cached ERP connection; used by tests and shutdown hooks. */
export async function closeErpClient(): Promise<void> {
  const current = state();
  const client = current.client;
  current.client = undefined;
  current.connecting = undefined;
  current.connectingFor = undefined;
  current.uriFingerprint = undefined;
  if (client) await client.close().catch(() => undefined);
}

export type ErpSchemaInfo = {
  database: string;
  collection: string;
  configured: boolean;
  available: boolean;
  /** Field that holds the actual Print Description for this ERP deployment. */
  printDescriptionField: (typeof ERP_PRINT_DESCRIPTION_FIELDS)[number] | null;
  printDescriptionFieldsPresent: string[];
  message?: string;
};

/**
 * Read-only schema introspection of the ERP barcodeLabel collection. It finds
 * which existing field carries the Print Description instead of assuming the
 * field name.
 */
export async function inspectErpSchema(): Promise<ErpSchemaInfo> {
  const base: ErpSchemaInfo = {
    database: ERP_DATABASE_NAME,
    collection: ERP_BARCODE_COLLECTION,
    configured: isErpConfigured(),
    available: false,
    printDescriptionField: null,
    printDescriptionFieldsPresent: [],
  };
  if (!isErpConfigured()) {
    return {
      ...base,
      message:
        "ERP_MONGODB is not configured. Add the read-only Woven Essence ERP connection string to .env.local.",
    };
  }

  let db: Db;
  try {
    db = await getErpDb();
  } catch (error) {
    return {
      ...base,
      message: error instanceof Error ? error.message : ERP_CONNECTION_ERROR,
    };
  }

  const collection = db.collection(ERP_BARCODE_COLLECTION);
  const present: string[] = [];
  let primary: ErpSchemaInfo["printDescriptionField"] = null;

  for (const field of ERP_PRINT_DESCRIPTION_FIELDS) {
    const exists = await collection.findOne(
      { [field]: { $exists: true } },
      { projection: { _id: 1 } },
    );
    const populated = exists
      ? await collection.findOne(
          { [field]: { $exists: true, $nin: [null, ""] } },
          { projection: { _id: 1 } },
        )
      : null;
    if (exists) present.push(field);
    if (populated && !primary) primary = field;
  }

  return {
    ...base,
    available: true,
    printDescriptionField: primary ?? (present[0] as ErpSchemaInfo["printDescriptionField"]) ?? null,
    printDescriptionFieldsPresent: present,
  };
}

export type ErpCandidate = ErpProductSnapshot;

const cleanString = (value: unknown): string => {
  if (typeof value === "string") return value.replace(/\s+/g, " ").trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
};

export function normalizeErpBarcode(value: unknown): string {
  return cleanString(value).toUpperCase();
}

function extractPrintDescription(doc: Record<string, unknown>): {
  text: string;
  field?: string;
} {
  for (const field of ERP_PRINT_DESCRIPTION_FIELDS) {
    const text = cleanString(doc[field]);
    if (text) return { text, field };
  }
  const supplier = cleanString(doc.supplierDescription);
  if (supplier) return { text: supplier, field: "supplierDescription" };
  return { text: "" };
}

function isHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

function collectImageUrls(doc: Record<string, unknown>): string[] {
  const urls = new Set<string>();
  for (const key of ["imageUrl", "filePath"]) {
    const value = cleanString(doc[key]);
    if (value && isHttpUrl(value)) urls.add(value);
  }
  const ecom = doc.ecomImages;
  if (Array.isArray(ecom)) {
    for (const entry of ecom) {
      if (!entry || typeof entry !== "object") continue;
      const record = entry as Record<string, unknown>;
      for (const key of ["imageUrl", "filePath"]) {
        const value = cleanString(record[key]);
        if (value && isHttpUrl(value)) urls.add(value);
      }
    }
  }
  return [...urls].slice(0, 8);
}

/** Maps one raw ERP barcodeLabel document to a sanitized snapshot. */
export function mapErpBarcodeDoc(doc: Record<string, unknown>): ErpCandidate {
  const barcodeNo = normalizeErpBarcode(doc.barcodeNo);
  const { text: printDescription, field: printDescriptionField } =
    extractPrintDescription(doc);
  const itemCode = cleanString(doc.itemCode) || undefined;
  const productName = cleanString(doc.itemName) || undefined;
  const supplierDescription = cleanString(doc.supplierDescription) || undefined;
  const fabricParts = [cleanString(doc.p_m_f), cleanString(doc.fma)].filter(
    (value, index, list) => value && list.indexOf(value) === index,
  );
  const fabricType = fabricParts.length ? fabricParts.join(" / ") : undefined;
  const colour = cleanString(doc.colour) || cleanString(doc.color) || undefined;
  const referenceCode = cleanString(doc.designNo) || itemCode;
  const attributes: string[] = [];
  const goodsType = cleanString(doc.goodsType);
  const silkMark = cleanString(doc.silkMark);
  if (goodsType) attributes.push(`Goods type: ${goodsType}`);
  if (silkMark) attributes.push(`Silk mark: ${silkMark}`);
  const imageUrls = collectImageUrls(doc);

  const snapshot: ErpCandidate = {
    barcodeNo,
    printDescription,
    printDescriptionField,
    itemCode,
    productName,
    supplierDescription,
    fabricType,
    colour,
    attributes: attributes.length ? attributes : undefined,
    referenceCode,
    imageUrls: imageUrls.length ? imageUrls : undefined,
    status: cleanString(doc.status) || undefined,
    source: cleanString(doc.source) || undefined,
  };
  return snapshot;
}

/** Stable hash over the product identity fields used in generation identity. */
export function fingerprintErpSnapshot(snapshot: ErpProductSnapshot): string {
  const payload = JSON.stringify([
    snapshot.barcodeNo,
    snapshot.printDescription.toLowerCase(),
    snapshot.itemCode ?? "",
    snapshot.productName ?? "",
    snapshot.fabricType ?? "",
    snapshot.colour ?? "",
    snapshot.referenceCode ?? "",
    snapshot.attributes ?? [],
    snapshot.productCategory ?? "",
  ]);
  return crypto.createHash("sha256").update(payload).digest("hex").slice(0, 20);
}

function normalizedPrintDescription(snapshot: ErpProductSnapshot): string {
  return cleanString(snapshot.printDescription).toLowerCase();
}

function preferCandidate(candidates: ErpCandidate[]): ErpCandidate {
  const score = (item: ErpCandidate): number => {
    let value = 0;
    if ((item.status ?? "").toUpperCase() === "IN_STOCK") value += 100;
    if (item.printDescription) value += 20;
    if (item.itemCode) value += 5;
    if (item.productName) value += 3;
    if (item.fabricType) value += 3;
    if (item.supplierDescription) value += 2;
    if (item.imageUrls?.length) value += 2;
    if (item.colour) value += 1;
    if (item.attributes?.length) value += 1;
    return value;
  };
  return [...candidates].sort((a, b) => score(b) - score(a))[0];
}

export type ErpResolution = {
  status: ErpMatchStatus;
  matchCode: string;
  snapshot?: ErpProductSnapshot;
  message?: string;
};

/**
 * Resolves the ERP rows for one barcode. The ERP often holds more than one
 * row per barcode (for example a re-imported row with only partial metadata
 * next to the enriched row). Rows only conflict when they carry different
 * Print Descriptions; rows that agree on the Print Description are treated as
 * duplicates and the most complete row is chosen.
 */
export function resolveErpBarcode(
  barcode: string,
  candidates: ErpCandidate[],
): ErpResolution {
  const normalized = normalizeErpBarcode(barcode);
  if (candidates.length === 0) {
    return {
      status: "not_found",
      matchCode: ERP_MATCH_CODES.not_found,
      message: `Barcode ${normalized} was not found in the ERP barcodeLabel collection.`,
    };
  }

  const distinctDescriptions = new Set(
    candidates
      .map((candidate) => normalizedPrintDescription(candidate))
      .filter((description) => description.length > 0),
  );
  if (distinctDescriptions.size > 1) {
    const conflictSummary = candidates.slice(0, 6).map((candidate) => {
      const parts = [
        candidate.status ? `status ${candidate.status}` : "",
        candidate.itemCode ? `item ${candidate.itemCode}` : "",
        candidate.printDescription ? `"${candidate.printDescription}"` : "(no print description)",
      ].filter(Boolean);
      return parts.join(" · ");
    });
    const snapshot: ErpProductSnapshot = {
      barcodeNo: normalized,
      printDescription: "",
      matchedRecords: candidates.length,
      conflictSummary,
    };
    snapshot.fingerprint = fingerprintErpSnapshot(snapshot);
    return {
      status: "conflict",
      matchCode: ERP_MATCH_CODES.conflict,
      snapshot,
      message: `Barcode ${normalized} has ${candidates.length} ERP records with conflicting product details. Flagged for manual review.`,
    };
  }

  const best = preferCandidate(candidates);
  const snapshot: ErpProductSnapshot = {
    ...best,
    barcodeNo: normalized,
    matchedRecords: candidates.length,
  };
  snapshot.fingerprint = fingerprintErpSnapshot(snapshot);

  if (!snapshot.printDescription) {
    return {
      status: "print_description_missing",
      matchCode: ERP_MATCH_CODES.print_description_missing,
      snapshot,
      message: `Barcode ${normalized} exists in the ERP but has no Print Description.`,
    };
  }

  return {
    status: "matched",
    matchCode: ERP_MATCH_CODES.matched,
    snapshot,
  };
}

type ErpItemDoc = {
  itemCode?: string;
  name?: string;
  description?: string;
  subGroupId?: unknown;
  attributeAddonIds?: unknown[];
};

type ErpGroupDoc = { _id: unknown; name?: string };
type ErpAttributeDoc = { _id: unknown; name?: string };

/** Optional batch enrichment from item, productgroup and attributeaddon. */
async function enrichCandidatesFromItems(
  db: Db,
  candidatesByBarcode: Map<string, ErpCandidate[]>,
): Promise<void> {
  const all = [...candidatesByBarcode.values()].flat();
  const itemCodes = [
    ...new Set(all.map((candidate) => candidate.itemCode).filter(Boolean) as string[]),
  ];
  if (itemCodes.length === 0) return;

  try {
    const items = (await db
      .collection(ERP_ITEM_COLLECTION)
      .find(
        { itemCode: { $in: itemCodes } },
        {
          projection: {
            _id: 0,
            itemCode: 1,
            name: 1,
            description: 1,
            subGroupId: 1,
            attributeAddonIds: 1,
          },
        },
      )
      .toArray()) as unknown as ErpItemDoc[];
    if (items.length === 0) return;

    const itemsByCode = new Map<string, ErpItemDoc>();
    const groupIds = new Map<string, unknown>();
    const attributeIds = new Map<string, unknown>();

    for (const item of items) {
      if (item.itemCode) itemsByCode.set(item.itemCode, item);
      const groupKey = item.subGroupId != null ? String(item.subGroupId) : "";
      if (groupKey) groupIds.set(groupKey, item.subGroupId);
      if (Array.isArray(item.attributeAddonIds)) {
        for (const id of item.attributeAddonIds) {
          if (id == null) continue;
          attributeIds.set(String(id), id);
        }
      }
    }

    const groupNames = new Map<string, string>();
    if (groupIds.size > 0) {
      try {
        const groups = (await db
          .collection(ERP_PRODUCT_GROUP_COLLECTION)
          .find(
            { _id: { $in: [...groupIds.values()] as ObjectId[] } },
            { projection: { _id: 1, name: 1 } },
          )
          .toArray()) as unknown as ErpGroupDoc[];
        for (const group of groups) {
          const name = cleanString(group.name);
          if (name) groupNames.set(String(group._id), name);
        }
      } catch {
        // Enrichment is best-effort and must never break a barcode lookup.
      }
    }

    const attributeNames = new Map<string, string>();
    if (attributeIds.size > 0) {
      try {
        const attributes = (await db
          .collection(ERP_ATTRIBUTE_COLLECTION)
          .find(
            { _id: { $in: [...attributeIds.values()] as ObjectId[] } },
            { projection: { _id: 1, name: 1 } },
          )
          .toArray()) as unknown as ErpAttributeDoc[];
        for (const attribute of attributes) {
          const name = cleanString(attribute.name);
          if (name) attributeNames.set(String(attribute._id), name);
        }
      } catch {
        // Enrichment is best-effort and must never break a barcode lookup.
      }
    }

    for (const candidate of all) {
      if (!candidate.itemCode) continue;
      const item = itemsByCode.get(candidate.itemCode);
      if (!item) continue;
      if (!candidate.productName) {
        candidate.productName = cleanString(item.name) || undefined;
      }
      if (item.subGroupId != null) {
        const category = groupNames.get(String(item.subGroupId));
        if (category) candidate.productCategory = category;
      }
      const extras: string[] = [];
      if (Array.isArray(item.attributeAddonIds)) {
        for (const id of item.attributeAddonIds) {
          const name = id != null ? attributeNames.get(String(id)) : undefined;
          if (name) extras.push(`Attribute: ${name}`);
        }
      }
      if (extras.length) {
        candidate.attributes = [...(candidate.attributes ?? []), ...extras];
      }
      if (!candidate.supplierDescription && cleanString(item.description)) {
        candidate.supplierDescription = cleanString(item.description);
      }
    }
  } catch {
    // Optional collection may not exist or may be restricted; ignore.
  }
}

const ERP_LOOKUP_CHUNK_SIZE = 300;

/**
 * Batched read-only lookup of ERP products by barcode. Returns a resolution
 * for every requested barcode (including not_found entries).
 */
export async function lookupErpProducts(
  barcodes: string[],
): Promise<Map<string, ErpResolution>> {
  const normalized = [
    ...new Set(barcodes.map((value) => normalizeErpBarcode(value)).filter(Boolean)),
  ];
  const results = new Map<string, ErpResolution>();
  if (normalized.length === 0) return results;

  const db = await getErpDb();
  const collection = db.collection(ERP_BARCODE_COLLECTION);
  const docsByBarcode = new Map<string, ErpCandidate[]>();

  for (let offset = 0; offset < normalized.length; offset += ERP_LOOKUP_CHUNK_SIZE) {
    const chunk = normalized.slice(offset, offset + ERP_LOOKUP_CHUNK_SIZE);
    const chunkSet = new Set(chunk);
    const variants = new Set<string>();
    for (const barcode of chunk) {
      variants.add(barcode);
      variants.add(barcode.toUpperCase());
      variants.add(barcode.toLowerCase());
    }

    const docs = await collection
      .find(
        { barcodeNo: { $in: [...variants] } },
        { projection: ERP_BARCODE_PROJECTION },
      )
      .toArray();

    for (const doc of docs) {
      const record = doc as unknown as Record<string, unknown>;
      const key = normalizeErpBarcode(record.barcodeNo);
      if (!key || !chunkSet.has(key)) continue;
      const candidate = mapErpBarcodeDoc(record);
      const list = docsByBarcode.get(key) ?? [];
      list.push(candidate);
      docsByBarcode.set(key, list);
    }
  }

  await enrichCandidatesFromItems(db, docsByBarcode);

  for (const barcode of normalized) {
    const candidates = docsByBarcode.get(barcode) ?? [];
    const resolution = resolveErpBarcode(barcode, candidates);
    // Product category enrichment can change the identity signature only
    // after all records share the same enriched value, so refresh fingerprint.
    if (resolution.snapshot) {
      resolution.snapshot.fingerprint = fingerprintErpSnapshot(resolution.snapshot);
    }
    results.set(barcode, resolution);
  }

  return results;
}

export type ErpCatalogStatus = {
  configured: boolean;
  available: boolean;
  printDescriptionField: string | null;
  message?: string;
};

/** Safe status summary for API responses (never includes the connection string). */
export async function erpCatalogStatus(): Promise<ErpCatalogStatus> {
  if (!isErpConfigured()) {
    return {
      configured: false,
      available: false,
      printDescriptionField: null,
      message:
        "ERP_MONGODB is not configured on the server. Add the read-only Woven Essence ERP connection string to .env.local, then restart the app and worker.",
    };
  }
  try {
    const schema = await inspectErpSchema();
    return {
      configured: true,
      available: schema.available,
      printDescriptionField: schema.printDescriptionField,
      message: schema.message,
    };
  } catch {
    return {
      configured: true,
      available: false,
      printDescriptionField: null,
      message: ERP_CONNECTION_ERROR,
    };
  }
}

/**
 * Builds the identity context passed to the prompt builder from an ERP
 * snapshot and/or a manual description. It never includes cost or confidential
 * fields.
 */
export function buildErpPromptContext(input: {
  barcode?: string;
  snapshot?: ErpProductSnapshot;
  manualDescription?: string;
  fallback?: boolean;
}): ErpPromptContext | undefined {
  const barcode = input.barcode?.trim() || input.snapshot?.barcodeNo || undefined;
  const manual = input.manualDescription?.trim() ?? "";
  const description = manual || input.snapshot?.printDescription?.trim() || "";
  if (!barcode && !description && !input.snapshot) return undefined;

  return {
    barcode,
    printDescription: description || undefined,
    productCategory: input.snapshot?.productCategory,
    itemCode: input.snapshot?.itemCode,
    fabricType: input.snapshot?.fabricType,
    attributes: input.snapshot?.attributes,
    source: manual ? "manual" : description ? "erp" : "ai",
  };
}

export { ERP_MATCH_CODES };
