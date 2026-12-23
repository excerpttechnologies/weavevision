# WeaveVision AI STUDIO

A Next.js creative studio for textile and fashion imagery. Create a new image from
a text prompt or upload a saree or fabric photo and transform it into a premium
catalog image with the OpenAI image API.

The app builds the prompt on the server. You do not write prompts. All ten default
templates are seeded into the database. Product colour, border, pallu and motifs
are preserved as far as the image model allows.

![WeaveVision AI STUDIO](https://5.imimg.com/data5/SELLER/Default/2024/3/397890291/IN/LK/ZB/98782243/8-1000x1000.jpeg)

## Quick start

```bash
npm install
cp .env.example .env.local
# Add OPENAI_API_KEY to .env.local
npm run dev
```

Open http://localhost:3000. Explore the dashboard, create an image from text, or
upload a product photo and use the default **Saree to Black Mannequin** template.

Without `OPENAI_API_KEY` the whole interface works, but **Analyze product** and
**Generate image** return a clear "key missing" message. No mock images are used.

### Bulk catalog queue (Redis + BullMQ)

Bulk Catalog runs on a Redis-backed BullMQ queue with a separate worker process.

1. Add `REDIS_URL=redis://localhost:6379` (or your Redis provider URL) to `.env.local`.
2. Restart the app: `npm run dev` or `npm start`.
3. Start the worker in a second terminal: `npm run worker`.

Then open **Bulk Catalog**, add up to 25 product photos, choose one look and queue
the job. The worker generates one product at a time with the same prompt builder,
spending limits and OpenAI call as the studio. Finished products can be downloaded
as one ZIP file from the job card. Jobs keep running when you close the page.

Without `REDIS_URL`, the Bulk Catalog page explains the setup and does not queue
jobs. Use a standard Redis server (`redis://` or `rediss://`); REST-only Redis
services do not work with BullMQ.

## What works

- Drag-and-drop upload, file browse, paste image URL, multiple product views,
  optional fabric close-ups and a style reference.
- Ten default prompt templates, seeded into MongoDB or the local JSON store.
- Three-panel studio: upload, settings, results.
- Visual background, pose, model and quality controls.
- Server-side dynamic prompt builder with product-fidelity instructions.
- Optional product analysis with a vision model and editable attributes.
- Real OpenAI image editing with reference images (`/v1/images/edits`) and
  text-to-image generation (`/v1/images/generations`).
- Generation history, gallery, save/unsave, review flag, download, delete,
  regenerate and reuse settings.
- Token usage and cost tracking from API responses, with USD and INR display.
- Daily and monthly spending guards.
- Bulk Catalog: Redis + BullMQ background queue, up to 25 products per job, live
  progress, per-product errors and one ZIP download for all finished images.
- 25 built-in model profiles with reusable reference images (generated synthetic
  images in `public/models`). A selected model reference is sent as the last input
  image and controls only the face, hair, skin tone and build.
- Single-user password gate, upload validation, SSRF checks, rate limits,
  request de-duplication and no automatic retries.
- Responsive layout and dark mode, with a navy and teal creative-studio design.

## Environment

| Variable | Purpose |
| --- | --- |
| `OPENAI_API_KEY` | Required for live analysis and generation. Server only. |
| `OPENAI_IMAGE_MODEL` | Image model. Default `gpt-image-2.6-sunburst`. |
| `OPENAI_VISION_MODEL` | Analysis model. Default `gpt-6.2-sol`. |
| `REDIS_URL` | Optional Redis URL for the Bulk Catalog queue. Needs `npm run worker`. |
| `MONGODB_URI` | Optional MongoDB connection string. |
| `R2_ACCOUNT_ID` | Optional Cloudflare R2 account id. |
| `R2_ACCESS_KEY_ID` | Optional R2 access key. |
| `R2_SECRET_ACCESS_KEY` | Optional R2 secret. |
| `R2_BUCKET_NAME` | Optional R2 bucket. |
| `R2_PUBLIC_BASE_URL` | Public base URL for stored images. |
| `APP_PASSWORD` | Optional studio password. Empty means open local mode. |
| `AUTH_SECRET` | Signature secret for the session cookie. |
| `USD_TO_INR` | Initial display rate. Can be changed in Settings. |

### Fallbacks

- **Database:** if `MONGODB_URI` is empty, data is stored in `.data/db.json`.
- **Storage:** if R2 is not configured, images are stored in `.data/uploads` and
  served by `/api/files/[...path]`.

Both fallbacks let the app run locally without extra accounts. Set MongoDB and R2
for a production deployment.

## OpenAI model and parameter notes

Verified against the official OpenAI documentation on 2026-12-21:

- Current image models include `gpt-image-2.6-sunburst` (detail),
  `gpt-image-2.6-flare` (speed), `gpt-image-2.5-sunburst`,
  `gpt-image-2.5-flare` and `gpt-image-2`.
- `gpt-image-1` and earlier GPT Image models are shut down (23 October 2026).
- Edits accept up to 16 reference images. Sizes used here: `1024x1536`,
  `1024x1024`, `1536x1024`. Quality values used: `low`, `medium`, `high`.
- Token rates for GPT Image 2.5/2.6: text input $5, image input $8 and image
  output $30 per 1M tokens. The app calculates cost from the returned `usage`
  block. It does not use a fixed price per image.

The pre-generation cost figure is an estimate based on prompt length, input
image count and documented output-token figures. The post-generation figure uses
provider-reported tokens and is labeled separately.

## API routes

| Route | Method | Purpose |
| --- | --- | --- |
| `/api/upload` | POST | Validate, resize and store an uploaded image. |
| `/api/images/import` | POST | Import a public image URL with SSRF protection. |
| `/api/images/analyze` | POST | Read product attributes with a vision model. |
| `/api/images/generate` | POST | Build prompt, call OpenAI image generation or edits, store result. |
| `/api/images/history` | GET | List generations with filters. |
| `/api/images/[id]` | GET, PATCH, DELETE | Read, save/review or delete a generation. |
| `/api/templates` | GET, POST | List or create templates. |
| `/api/templates/[id]` | PATCH, DELETE | Update or delete a custom template. |
| `/api/templates/restore` | POST | Restore the seeded default wording. |
| `/api/usage` | GET | Totals, limits, 14-day series and recent items. |
| `/api/settings` | GET, POST | Read or save workspace settings and server status. |
| `/api/models` | GET, POST | Read the model library or add a custom profile. |
| `/api/models/[id]` | DELETE | Delete a custom profile. |
| `/api/bulk` | GET, POST | List bulk jobs or queue a new bulk catalog job. |
| `/api/bulk/[id]` | GET | Read one bulk job and its per-product progress. |
| `/api/bulk/[id]/zip` | GET | Download all finished images of a bulk job as a ZIP. |
| `/api/files/[...path]` | GET | Serve local stored images. |

## Product fidelity

Every prompt gets the required fidelity paragraph. The product images come first
in the reference list. The style reference, when supplied, is described as a set,
camera and lighting reference only. The prompt explicitly says to ignore the blue
saree in the default style image and to keep the uploaded product's own colour.

If the selected model or mannequin comes from the 25 built-in model profiles, its
reference image is sent after the style reference and described as a model
reference only: face, hair, skin tone and build come from it, never the clothing.
Custom text-only profiles work as before.

The app labels every result as an AI visualization. A person must review the image
against the real textile before it is published. The images are not guaranteed to
reproduce every thread or motif exactly.

## Validation

```bash
npm run typecheck
npm run lint
npm run build
```

## Scope choices

This is the smallest complete version of the brief that meets the main goal:
upload a saree, choose the black mannequin template, click Generate and get a
catalog image.

Built: studio, ten templates, model/background/pose libraries, analysis, history,
gallery, usage, settings, templates, auth, uploads, local/Mongo storage,
local/R2 storage, real OpenAI edits, cost tracking, Redis/BullMQ bulk queue with
ZIP download, and reusable reference images for the 25 built-in model profiles.

Not built: separate per-tool system prompts. The extra tool pages link to the same
studio (or to Bulk Catalog) with a preselected template. Custom model profiles are
text-only. ZIP files include the generated images and a `manifest.txt`; they are
not zipped per CSV or marketplace format.

Live generation was not tested because no OpenAI API key was available in this
workspace. Add a valid key and run one generation to verify the provider account,
model access and image quality. The Redis/BullMQ queue was tested with a local
Redis server without an OpenAI key, so products fail with a clear "key missing"
message; complete a job with a valid key to check the successful path end to end.
