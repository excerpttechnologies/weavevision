import assert from "node:assert/strict";
import { BACKGROUNDS, LIGHTING_OPTIONS, POSES, QUALITY_OPTIONS } from "./options";
import {
  ERP_MATCH_CODES,
  catalogProductProfile,
  detectErpImageConflict,
  detectProductKind,
  extractBarcodeFromFileName,
  extractBarcodeFromKey,
  extractProductBarcode,
  matchGarmentCategory,
} from "./catalog-automation";
import {
  buildErpPromptContext,
  closeErpClient,
  erpCatalogStatus,
  fingerprintErpSnapshot,
  lookupErpProducts,
  mapErpBarcodeDoc,
  resolveErpBarcode,
  type ErpCandidate,
} from "./erp";
import { buildPrompt, findSubject } from "./prompt-builder";
import type { CatalogProductKind, GenerationSettings, TemplateRecord } from "./types";

const template: TemplateRecord = {
  id: "saree-black-mannequin",
  kind: "template",
  name: "Saree black mannequin",
  description: "Catalog shot",
  instructions: "Photograph the uploaded saree.",
  category: "saree",
  enabled: true,
  isSystem: true,
  isDefault: true,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

function settingsFor(overrides: Partial<GenerationSettings> = {}): GenerationSettings {
  return {
    category: "saree",
    templateId: template.id,
    templateName: template.name,
    subjectId: "black-mannequin",
    subjectName: "Black mannequin",
    backgroundId: BACKGROUNDS[0].id,
    backgroundName: BACKGROUNDS[0].name,
    poseId: POSES[0].id,
    poseName: POSES[0].name,
    lighting: LIGHTING_OPTIONS[0].id,
    quality: QUALITY_OPTIONS[1].id,
    qualityLabel: QUALITY_OPTIONS[1].label,
    aspectRatio: "portrait",
    size: "1024x1536",
    count: 1,
    ...overrides,
  };
}

let passed = 0;
function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
    })
    .catch((error) => {
      console.error(`FAILED: ${name}`);
      throw error;
    });
}

async function main(): Promise<void> {
  // ---------------------------------------------------------------- barcode extraction
  await test("extracts barcode from R2 object keys and view suffixes", () => {
    assert.equal(extractBarcodeFromKey("images/12A/12A1833.jpg"), "12A1833");
    assert.equal(extractBarcodeFromKey("images/12A/12A1833_1.jpg"), "12A1833");
    assert.equal(extractBarcodeFromKey("images/12A/12A1833_2.jpg"), "12A1833");
    assert.equal(extractBarcodeFromKey("images/12A/12A1833_closeup.jpg"), "12A1833");
    assert.equal(extractBarcodeFromFileName("12a1833 (1).jpg"), "12A1833");
    assert.equal(
      extractProductBarcode("12A1833", [
        "images/12A/12A1833.jpg",
        "images/12A/12A1833_1.jpg",
      ]),
      "12A1833",
    );
  });

  // ---------------------------------------------------------------- ERP mapping
  const mapped = mapErpBarcodeDoc({
    barcodeNo: "12a1833",
    printDescription: "BANARASI SILK SAREE",
    itemCode: "IT-100",
    itemName: "Banarasi Silk Saree",
    supplierDescription: "supplier text",
    p_m_f: "SILK",
    goodsType: "Saree",
    designNo: "D-12",
    status: "IN_STOCK",
    imageUrl: "https://cdn.example.com/a.jpg",
    // Confidential fields that must never be mapped:
    purRate: 123456,
    purchasePrice: 654321,
    supplierId: "supplier-secret-id",
    customerName: "Confidential Customer",
  });

  await test("maps ERP barcodeLabel fields and picks printDescription first", () => {
    assert.equal(mapped.barcodeNo, "12A1833");
    assert.equal(mapped.printDescription, "BANARASI SILK SAREE");
    assert.equal(mapped.printDescriptionField, "printDescription");
    assert.equal(mapped.itemCode, "IT-100");
    assert.equal(mapped.productName, "Banarasi Silk Saree");
    assert.equal(mapped.fabricType, "SILK");
    assert.equal(mapped.referenceCode, "D-12");
    assert.equal(mapped.status, "IN_STOCK");
    assert.deepEqual(mapped.imageUrls, ["https://cdn.example.com/a.jpg"]);
  });

  await test("ERP snapshot never contains confidential cost or supplier fields", () => {
    const serialized = JSON.stringify(mapped);
    assert.ok(!/123456|654321|supplier-secret-id|Confidential Customer/.test(serialized));
    assert.ok(!/purRate|purchasePrice|supplierId|customerName/.test(serialized));
  });

  await test("falls back to description then supplierDescription for Print Description", () => {
    const fromDescription = mapErpBarcodeDoc({
      barcodeNo: "10A1",
      description: "COTTON SAREE",
    });
    assert.equal(fromDescription.printDescription, "COTTON SAREE");
    assert.equal(fromDescription.printDescriptionField, "description");

    const fromSupplier = mapErpBarcodeDoc({
      barcodeNo: "10A2",
      supplierDescription: "SILK FABRIC",
    });
    assert.equal(fromSupplier.printDescription, "SILK FABRIC");
    assert.equal(fromSupplier.printDescriptionField, "supplierDescription");

    const none = mapErpBarcodeDoc({ barcodeNo: "10A3" });
    assert.equal(none.printDescription, "");
    assert.equal(none.printDescriptionField, undefined);
  });

  // ---------------------------------------------------------------- resolution
  await test("missing barcode resolves to ERP_RECORD_NOT_FOUND", () => {
    const resolution = resolveErpBarcode("12A9999", []);
    assert.equal(resolution.status, "not_found");
    assert.equal(resolution.matchCode, ERP_MATCH_CODES.not_found);
  });

  await test("matched barcode returns snapshot with fingerprint", () => {
    const resolution = resolveErpBarcode("12a1833", [mapped]);
    assert.equal(resolution.status, "matched");
    assert.equal(resolution.matchCode, ERP_MATCH_CODES.matched);
    assert.equal(resolution.snapshot?.barcodeNo, "12A1833");
    assert.equal(resolution.snapshot?.printDescription, "BANARASI SILK SAREE");
    assert.ok(resolution.snapshot?.fingerprint);
    assert.equal(resolution.snapshot?.matchedRecords, 1);
  });

  await test("record without Print Description resolves to PRINT_DESCRIPTION_MISSING", () => {
    const candidate = mapErpBarcodeDoc({ barcodeNo: "10A2492", itemCode: "IT-2" });
    const resolution = resolveErpBarcode("10A2492", [candidate]);
    assert.equal(resolution.status, "print_description_missing");
    assert.equal(resolution.matchCode, ERP_MATCH_CODES.print_description_missing);
    assert.equal(resolution.snapshot?.printDescription, "");
  });

  await test("conflicting ERP records for one barcode are flagged, not arbitrarily picked", () => {
    const candidates: ErpCandidate[] = [
      { ...mapped, printDescription: "BANARASI SILK SAREE" },
      { ...mapped, printDescription: "COTTON FABRIC" },
    ];
    const resolution = resolveErpBarcode("12A1833", candidates);
    assert.equal(resolution.status, "conflict");
    assert.equal(resolution.matchCode, ERP_MATCH_CODES.conflict);
    assert.equal(resolution.snapshot?.printDescription, "");
    assert.equal(resolution.snapshot?.conflictSummary?.length, 2);
  });

  await test("identical duplicate stock rows stay matched and prefer IN_STOCK", () => {
    const candidates: ErpCandidate[] = [
      { ...mapped, status: "HISTORY" },
      { ...mapped, status: "IN_STOCK" },
    ];
    const resolution = resolveErpBarcode("12A1833", candidates);
    assert.equal(resolution.status, "matched");
    assert.equal(resolution.snapshot?.matchedRecords, 2);
    assert.equal(resolution.snapshot?.status, "IN_STOCK");
  });

  await test("duplicate ERP rows with the same Print Description are not a conflict and pick the richer row", () => {
    // Mirrors live ERP duplicates: a re-imported row with partial metadata
    // next to the enriched row carrying the same Print Description.
    const enriched = mapErpBarcodeDoc({
      barcodeNo: "8A2451",
      itemCode: "4-F-VNS",
      itemName: "VARANASI",
      printDescription: "silk by viscose kathan checks weave fabric",
      supplierDescription: "kattau gold tissue fabric",
      p_m_f: "MIX",
      designNo: "kattau gold tissue fabric",
      status: "IN_STOCK",
      imageUrl: "https://cdn.example.com/8A2451.jpg",
    });
    const partial = mapErpBarcodeDoc({
      barcodeNo: "8A2451",
      itemCode: "4-F-VNS",
      itemName: "VARANASI",
      printDescription: "silk by viscose kathan checks weave fabric",
      designNo: "silk by viscose kathan checks weave fabric",
      status: "IN_STOCK",
    });
    const resolution = resolveErpBarcode("8A2451", [partial, enriched]);
    assert.equal(resolution.status, "matched");
    assert.equal(resolution.matchCode, ERP_MATCH_CODES.matched);
    assert.equal(resolution.snapshot?.matchedRecords, 2);
    assert.equal(resolution.snapshot?.printDescription, "silk by viscose kathan checks weave fabric");
    assert.equal(resolution.snapshot?.supplierDescription, "kattau gold tissue fabric");
    assert.equal(resolution.snapshot?.fabricType, "MIX");
  });

  await test("duplicate ERP row without a Print Description does not conflict with the described row", () => {
    const described = mapErpBarcodeDoc({
      barcodeNo: "12A1833",
      printDescription: "BANARASI SILK SAREE",
      itemCode: "IT-100",
    });
    const blank = mapErpBarcodeDoc({ barcodeNo: "12A1833", itemCode: "IT-100" });
    const resolution = resolveErpBarcode("12A1833", [blank, described]);
    assert.equal(resolution.status, "matched");
    assert.equal(resolution.snapshot?.printDescription, "BANARASI SILK SAREE");
  });

  await test("fingerprint is stable and changes when Print Description changes", () => {
    const base = fingerprintErpSnapshot({ ...mapped, fingerprint: undefined });
    const same = fingerprintErpSnapshot({ ...mapped, fingerprint: undefined });
    const changed = fingerprintErpSnapshot({
      ...mapped,
      printDescription: "COTTON SAREE",
      fingerprint: undefined,
    });
    assert.equal(base, same);
    assert.notEqual(base, changed);
  });

  // ---------------------------------------------------------------- classification
  await test("Print Description drives product kind for the spec examples", () => {
    const cases: [string, CatalogProductKind][] = [
      ["BANARASI SILK SAREE", "saree"],
      ["KANCHIPURAM SILK SAREE", "saree"],
      ["COTTON SAREE", "saree"],
      ["TISSUE FABRIC", "fabric"],
      ["COTTON FABRIC", "fabric"],
      ["ORGANZA FABRIC", "fabric"],
      ["SILK FABRIC", "fabric"],
      ["EMBROIDERED FABRIC", "fabric"],
      ["DUPATTA", "other-textile"],
      ["BLOUSE MATERIAL", "fabric"],
      ["DRESS MATERIAL", "fabric"],
      ["FAUX, MULTY PALLU DESIGNER WEAVE FABRIC", "fabric"],
    ];
    for (const [description, expected] of cases) {
      assert.equal(
        detectProductKind(undefined, "12A1833", "auto", description),
        expected,
        description,
      );
    }
  });

  await test("not every product is classified as a saree", () => {
    assert.equal(detectProductKind({ category: "cotton fabric" }, "12A1", "auto"), "fabric");
    assert.equal(detectProductKind({ category: "dupatta" }, "12A2", "auto"), "other-textile");
    // Vision-only guess must not override an explicit ERP Print Description.
    assert.equal(
      detectProductKind({ category: "saree" }, "12A3", "auto", "COTTON FABRIC"),
      "fabric",
    );
  });

  await test("Print Description maps to the matching garment category", () => {
    assert.equal(matchGarmentCategory(undefined, "BANARASI SILK SAREE"), "saree");
    assert.equal(matchGarmentCategory(undefined, "DUPATTA"), "dupatta");
    assert.equal(matchGarmentCategory(undefined, "BLOUSE MATERIAL"), "blouse");
    assert.equal(matchGarmentCategory(undefined, "DRESS MATERIAL"), "dress");
    assert.equal(matchGarmentCategory({ category: "Cotton saree" }), "saree");
    assert.equal(matchGarmentCategory(undefined, "TISSUE FABRIC"), "raw-fabric");
  });

  await test("catalogProductProfile picks saree, fabric and dupatta presentation", () => {
    const saree = catalogProductProfile("saree", undefined, "BANARASI SILK SAREE");
    assert.equal(saree.category, "saree");
    assert.equal(saree.subjectId, "black-mannequin");

    const fabric = catalogProductProfile("fabric", undefined, "TISSUE FABRIC");
    assert.equal(fabric.category, "raw-fabric");
    assert.equal(fabric.subjectId, "product-only");
    assert.equal(fabric.poseId, "fabric-close-up");

    const dupatta = catalogProductProfile("other-textile", undefined, "DUPATTA");
    assert.equal(dupatta.category, "dupatta");
    assert.equal(dupatta.poseId, "fabric-close-up");
  });

  // ---------------------------------------------------------------- conflict detection
  await test("detectErpImageConflict flags documented colour contradiction", () => {
    const snapshot = mapErpBarcodeDoc({
      barcodeNo: "12A1",
      printDescription: "RED COTTON SAREE",
    });
    const conflict = detectErpImageConflict(snapshot, {
      primaryColor: "royal blue",
      fabricTexture: "cotton",
    });
    assert.equal(conflict.conflict, true);
    assert.ok(conflict.reasons.some((reason) => /red/.test(reason) && /blue/.test(reason)));
  });

  await test("detectErpImageConflict stays quiet when ERP and images agree", () => {
    const snapshot = mapErpBarcodeDoc({
      barcodeNo: "12A2",
      printDescription: "RED COTTON SAREE",
    });
    const conflict = detectErpImageConflict(snapshot, {
      primaryColor: "crimson",
      fabricTexture: "soft cotton weave",
    });
    assert.equal(conflict.conflict, false);
    assert.deepEqual(conflict.reasons, []);
  });

  await test("detectErpImageConflict flags documented fibre contradiction", () => {
    const snapshot = mapErpBarcodeDoc({
      barcodeNo: "12A3",
      printDescription: "SILK FABRIC",
    });
    const conflict = detectErpImageConflict(snapshot, { fabricTexture: "cotton" });
    assert.equal(conflict.conflict, true);
    assert.ok(conflict.reasons.some((reason) => /silk/.test(reason) && /cotton/.test(reason)));
  });

  // ---------------------------------------------------------------- prompt builder
  await test("prompt includes ERP identity, fidelity and negative instructions", () => {
    const erp = buildErpPromptContext({
      snapshot: { ...mapped, productCategory: "Saree" },
    });
    assert.equal(erp?.source, "erp");
    const prompt = buildPrompt({
      template,
      settings: settingsFor(),
      attributes: { primaryColor: "royal blue", borderColor: "gold" },
      productImageCount: 2,
      subject: findSubject("black-mannequin"),
      erp,
    });
    assert.match(prompt, /ERP PRODUCT IDENTITY/);
    assert.match(prompt, /Barcode: 12A1833/);
    assert.match(prompt, /ERP Print Description: BANARASI SILK SAREE/);
    assert.match(prompt, /The ERP identifies this product as BANARASI SILK SAREE\./);
    assert.match(prompt, /never render this text or any label inside the image/);
    assert.match(
      prompt,
      /Do not redesign the product, invent motifs, change colours, add embroidery or introduce additional borders/,
    );
    assert.match(prompt, /Do not render any text, captions, labels, watermarks, logos, numbers or barcodes/);
  });

  await test("fabric products get fabric photography instructions instead of saree draping", () => {
    const fabricTemplate: TemplateRecord = {
      ...template,
      id: "premium-flat-lay",
      name: "Premium flat lay",
      category: "fabric",
      instructions: "Photograph the uploaded fabric.",
    };
    const erp = buildErpPromptContext({
      snapshot: mapErpBarcodeDoc({ barcodeNo: "10A2491", printDescription: "TISSUE FABRIC" }),
    });
    const prompt = buildPrompt({
      template: fabricTemplate,
      settings: settingsFor({
        category: "raw-fabric",
        templateId: fabricTemplate.id,
        subjectId: "product-only",
      }),
      attributes: { primaryColor: "ivory" },
      productImageCount: 2,
      subject: findSubject("product-only"),
      erp,
    });
    assert.match(prompt, /The ERP identifies this product as TISSUE FABRIC\./);
    assert.match(prompt, /premium textile fabric photography/);
    assert.match(prompt, /Do not turn loose fabric into a stitched garment/);
    assert.doesNotMatch(prompt, /traditional Nivi draping/);
  });

  await test("manual description overrides ERP description as prompt identity", () => {
    const erp = buildErpPromptContext({
      barcode: "12A5555",
      manualDescription: "HANDLOOM COTTON DUPATTA",
    });
    assert.equal(erp?.source, "manual");
    assert.equal(erp?.printDescription, "HANDLOOM COTTON DUPATTA");
    assert.match(
      buildPrompt({
        template,
        settings: settingsFor({ category: "dupatta", subjectId: "product-only" }),
        productImageCount: 1,
        subject: findSubject("product-only"),
        erp,
      }),
      /The ERP identifies this product as HANDLOOM COTTON DUPATTA\./,
    );
  });

  // ---------------------------------------------------------------- live read-only ERP check
  await test("ERP status reports unconfigured when ERP_MONGODB is absent", async () => {
    if (process.env.ERP_MONGODB) return;
    const status = await erpCatalogStatus();
    assert.equal(status.configured, false);
    assert.equal(status.available, false);
    assert.ok(status.message);
  });

  const liveBarcodes = (process.env.ERP_TEST_BARCODES ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  if (process.env.ERP_MONGODB && liveBarcodes.length > 0) {
    await test("read-only lookup against the configured ERP database", async () => {
      const status = await erpCatalogStatus();
      console.log(
        `[erp live] available=${status.available} printDescriptionField=${status.printDescriptionField ?? "n/a"}`,
      );
      assert.equal(status.available, true, status.message);
      const results = await lookupErpProducts(liveBarcodes);
      for (const barcode of liveBarcodes) {
        const resolution = results.get(barcode.toUpperCase());
        assert.ok(resolution, `no resolution for ${barcode}`);
        console.log(
          `[erp live] ${barcode}: ${resolution.matchCode}` +
            (resolution.snapshot?.printDescription
              ? ` · ${resolution.snapshot.printDescriptionField}=${JSON.stringify(resolution.snapshot.printDescription)}`
              : ""),
        );
      }
      await closeErpClient();
    });
  }

  console.log(`erp tests passed (${passed} checks)`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
