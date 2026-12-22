# BINISOFT GREEN CLOUD v0.2
Pilot lokal multi-tenant. Node.js 22.13+ (node:sqlite), pa npm dependencies.

## Nisja (macOS/Linux)
```bash
export ADMIN_EMAIL=admin@example.com
export ADMIN_PASSWORD='replace-with-a-long-unique-password'
node server.mjs
```
PowerShell: `$env:ADMIN_EMAIL='admin@example.com'` dhe `$env:ADMIN_PASSWORD='...'` pastaj `node server.mjs`.
Hap http://127.0.0.1:3000. Hyr si Super Admin, krijo biznesin dhe administratorin, dil e hyr si administratori i biznesit. Mund të shtosh punonjës. Fjalëkalimet e inicializimit përdoren vetëm kur nuk ekziston Super Admin. Mos i vendos kredencialet në Git.

## Testet
`node tests/integration.mjs` përdor një databazë të përkohshme. Shih TEST-RESULTS.txt.

## Arkitektura aktuale
Node HTTP + SQLite me transaksione, sasi integer në gram, kosto në cent/kg, FK tenant-scoped, session cookie HttpOnly/SameSite Strict, scrypt dhe autorizime në API. Super Admin krijon tenant; admin krijon staff; staff/admin menaxhojnë stokun. Origjina e lotit ruhet si furnizues i deklaruar, jo certifikim. Raporti i mbetjeve është kosto e regjistruar, jo kursim mjedisor i matur.

## Kufizime
Nuk është production-ready. Pa React/NestJS/Prisma/PostgreSQL, QR publik, Firebase, IoT, AI, backup automatik, reset password, MFA, menaxhim rolesh të avancuar ose test browser. SQLite lokal, jo multi-instance. Nuk ka import të automatizuar nga v0.1. Për HTTPS në të ardhmen duhet COOKIE_SECURE=1, konfigurim proxy, menaxhim secrets, rate limiting i përbashkët, audit sigurie, backups, PostgreSQL RLS dhe test izolimi. Mos e ekspozo direkt në internet. Databaza krijohet në nisjen e parë. HOST/PORT/DB_PATH konfigurueshme.

## v0.3
- Furnizuesit: regjistër i izoluar sipas biznesit (ende jo foreign key në lotet ekzistuese).
- Gjurmueshmëri publike: administratorët mund të publikojnë dhe revokojnë një URL me token të rastësishëm; nuk ekspozohen kostot apo sasitë. Nuk gjenerohet ende QR grafik.
- Matje manuale ditore të energjisë (kWh) dhe ujit (L), një matje për lloj dhe ditë.
- Raporti sipas periudhës: furnizimet, mbetjet, kostoja e mbetjeve dhe konsumi i regjistruar. Nuk pretendon kursime pa baseline.
- SQLite dhe Node.js mbeten stack-u lokal. Migrimi në PostgreSQL/NestJS/React/Firebase nuk është implementuar. UI nuk është testuar në browser.
- Përditësimi i databazës v0.2 është shtues; bëni backup përpara përdorimit. Nuk është testuar migrimi mbi një databazë ekzistuese reale.

## v0.4 — QR, recipes and baseline comparison

Run with Node.js 22.13+ as before. Back up the SQLite database before upgrading; new tables are created on startup. Migration from an actual populated v0.3 database has not been tested. No npm installation required: QR encoder is bundled with license notices in vendor/.

Set `PUBLIC_ORIGIN` to the externally reachable HTTPS origin before printing QR labels; default QR points to localhost and will not work from another device. Enable COOKIE_SECURE=1 behind HTTPS. Published tokens expose only the existing public lot fields; revoking a token invalidates printed links. SVG can be downloaded and printed. QR physical scanning has not been verified.

- Optional supplierId on receipt links a registered supplier; existing manual supplier records remain supported. Supplier names remain snapshots.
- Admin creates recipes with exact product names and kg per portion. Admin/staff register sales by recipe and integer servings. FEFO uses nonexpired lots ordered by expiration, then receipt date; the whole sale rolls back if any ingredient is unavailable. No external POS integration or retry idempotency yet.
- Compare two nonoverlapping chronological periods; resource reductions are estimated only if every day in both periods has a reading. Waste differences are descriptive and cannot establish savings without complete records and comparable activity. Export JSON from the UI. No verified environmental impact, tariffs, CO2 accounting or GPEK-specific certification.
- Browser UI and device scanning not tested. No IoT, production deployment, React/NestJS, PostgreSQL or Firebase migration in this release.

Tests: `node tests/integration.mjs` (52 passing checks, includes regression tests). See TEST-RESULTS.txt.

## v0.5 — Environmental pilot
- Existing v0.4 inventory, recipes, roles, QR, resource readings and comparison preserved.
- Energy and water: daily reading history and separately documented daily costs.
- Food waste: measured stock waste with reason and cost breakdown. Missing records are not evidence of zero waste.
- Recycling: non-food material, measured kg, destination and evidence reference. Not a diversion rate.
- Traceability: authenticated lot timeline, public revocable QR unchanged.
- Carbon: electricity-only estimate using a tenant-provided dated factor (kgCO2e/kWh) and explicit coverage. No default factor, Scope 1/3 or verified inventory.
- ESG: operational environmental, social and governance evidence report with JSON download; not assured or regulatory-compliant.
- Admin controls factor/cost/evidence; staff can record recycling; tenant filtering is enforced at the API.
- Additive SQLite migration. Back up real databases before upgrading. No production data included in repository.
- PostgreSQL/Neon integration and public deployment require separate validation. No IoT or automated audit assurance.

### Optional PostgreSQL (Neon)
Install locked dependencies with `npm ci`. SQLite remains the local default. Set `DATABASE_URL` to a dedicated PostgreSQL database to use the asynchronous PostgreSQL adapter. Production requires DATABASE_URL; it never silently falls back to ephemeral SQLite. First startup creates additive tables and requires ADMIN_EMAIL / ADMIN_PASSWORD only if no super admin exists. Configure secrets in the hosting dashboard, never in Git. Set NODE_ENV=production, HOST=0.0.0.0, COOKIE_SECURE=1, and the public HTTPS origin for QR labels. Health endpoint: /health (database connectivity).

`npm test` defaults to SQLite; `TEST_DATABASE_URL` runs the same tests against a **disposable empty** PostgreSQL database, not production. An existing SQLite database is not automatically copied to PostgreSQL; preserve it and plan an explicit verified migration before switching. No Firebase authentication or synchronization is implemented; Firebase may later be used as an optional separate notification provider.

## v0.6 — Utility operations (2026-12-22)
- Tenant-scoped utility providers (manual, KESCO or Hidroregjioni adapter metadata), meter register and non-destructive label/location edits. Serial number/provider identity stays fixed so historical readings retain their meaning.
- Manual daily interval consumption: energy kWh, water m3. Existing v0.5 aggregate readings remain independent (water L); no double counting.
- Manual, CSV and PDF-reviewed invoices. CSV header: `invoice_number,period_start,period_end,consumption,unit,total_eur`. Use ISO dates, decimal point, kWh or m3, EUR with up to two decimals. Maximum 200 rows, all-or-nothing transaction. Duplicate numbers and overlapping billing periods per meter are rejected; credit notes and adjustments are not supported in this pilot.
- PDF preview: text-layer documents only, up to 1 MiB and 10 pages; isolated worker, extraction timeout. The operator must review extracted text and enter/confirm invoice fields. Only hash, draft metadata and confirmed fields are persisted; original PDFs and extracted full text are not stored. No OCR or provider-specific extraction guarantee.
- Consumption analytics for up to 366 days: separate daily and invoiced totals, data coverage, partial-bill exclusions. Anomaly flags use median of at least 7 previous readings within 30 days, 50% deviation (or positive after zero baseline). Forecast extrapolates daily billed cost from last 2–3 completed bills to 30 days; not a tariff or guaranteed saving.
- ESG PDF (English): combines v0.5 recorded environmental/social/governance summaries with separate utility datasets, coverage, anomalies and forecasts. Authenticated download; not a certified ESG declaration.
- KESCO and Hidroregjioni interfaces deliberately return not configured / 503 for sync. No API endpoints, scraping, network requests or credentials are configured. Official access and contracts are prerequisites.
- New tables are additive, with composite tenant/meter/provider/draft foreign keys. All new reads are scoped by server-side session tenant and mutations are admin-only. Invoice imports use transactions. No RLS or external penetration test; legacy authentication uses local rate limiting and must be reviewed before scaling/public production.
- Tests: `npm test` (SQLite), `TEST_DATABASE_URL=... npm test` (disposable empty PostgreSQL only); `node tests/upgrade.mjs /path/to/v0.5` tests populated SQLite migration. Frontend syntax checked; browser acceptance testing and real-provider invoice examples remain pending.
