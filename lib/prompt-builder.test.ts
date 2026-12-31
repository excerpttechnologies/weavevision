import assert from "node:assert/strict";
import { BACKGROUNDS, POSES, LIGHTING_OPTIONS, QUALITY_OPTIONS } from "./options";
import { buildPrompt, findSubject } from "./prompt-builder";
import type { TemplateRecord } from "./types";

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

const prompt = buildPrompt({
  template,
  settings: {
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
  },
  attributes: { primaryColor: "deep purple", borderColor: "gold" },
  styleReferenceSupplied: true,
  subjectReferenceSupplied: false,
  productImageCount: 1,
  subject: findSubject("black-mannequin"),
});

assert.match(prompt, /STYLE REFERENCE ONLY/);
assert.match(prompt, /Copy only its mannequin appearance, background, camera angle, lighting and composition/);
assert.match(prompt, /The saree colour, design, border, pallu and motifs must come only from the uploaded product image/);
assert.match(prompt, /deep purple/);

console.log("prompt tests passed");
