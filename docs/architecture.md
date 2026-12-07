# System Architecture

This document provides a technical deep dive into the **Online Travel Agency (OTA) Platform** architecture, covering workspace organization, physical tenant isolation, relational data modeling, core backend patterns, and external supplier integration mechanics.

> [!NOTE]
> Features marked **Implemented** reflect active modules in the core backend (Phases 1–3 core). Features marked **Planned** are architectural commitments or schema-ready foundations scheduled for upcoming phases (remaining Phase 3 items and Phases 4–8).

---

## 1. Monorepo Layout & Isolation Model

### Single-Tenant / Database-per-Tenant Isolation
The OTA Platform uses a **Single-Tenant / Database-per-Tenant** physical isolation architecture ([ADR-001](decisions.md#adr-001-single-tenant--database-per-tenant-isolation)). There is no `tenants` table, no `tenant_id` foreign key on business tables, and no PostgreSQL Row Level Security (RLS) policy overhead. Each agency deployment connects exclusively to its own dedicated PostgreSQL 15 database.

### Workspace Structure
Orchestrated with **`pnpm` (`pnpm@9.0.0`)** and **Turborepo** (`turbo.json`, `pnpm-workspace.yaml`) on **Node `>=18`**:

```text
ota-platform/
├── apps/
│   ├── api/                 # [Implemented] NestJS 10 REST API, Drizzle ORM, Swagger (/api/docs), JWT auth, supplier adapters
│   ├── storefront/          # [Planned — Phase 5] Next.js e-commerce storefront (mandatory SSR, Tailwind CSS; scaffolded)
│   └── admin/               # [Planned — Phase 6] Vite/React + Tailwind CSS agency admin dashboard (scaffolded)
├── packages/
│   └── shared/              # [Implemented] @ota/shared — Drizzle PostgreSQL schema, relations, inferred TS types, drizzle-kit scripts
├── docker-compose.yml       # Local PostgreSQL 15 container (postgres:15-alpine)
├── pnpm-workspace.yaml
└── turbo.json
```

| Workspace | Package Name | Responsibilities | Status |
| :--- | :--- | :--- | :--- |
| `apps/api` | `api` | NestJS 10 core backend, `DatabaseModule`, `AuthModule`, Catalog CRUD modules, `BookingModule`, `IntegrationModule`, OpenAPI Swagger (`/api/docs`) | **Implemented** |
| `packages/shared` | `@ota/shared` | Single source of truth for Drizzle PostgreSQL tables, enums, relations, inferred TypeScript types, and `drizzle-kit` scripts (`db:generate`, `db:push`, `db:studio`) | **Implemented** |
| `apps/storefront` | `storefront` | SEO-first, strictly Server-Side Rendered (SSR) customer booking application using Next.js and Tailwind CSS | **Planned (Phase 5)** |
| `apps/admin` | `admin` | Agency operations console using Vite, React Functional Components, and Tailwind CSS | **Planned (Phase 6)** |

### Local Infrastructure & Environment Contract
- **Containerized Database (`docker-compose.yml`):** Provisions `postgres:15-alpine` (e.g., container `ota_db`, database `ota_db`, port `5432:5432`, persistent volume `ota_pgdata`).
- **Required API Environment Variables (`apps/api/.env` — never committed to source control):**
  - `DATABASE_URL` — PostgreSQL connection string consumed by `DatabaseModule` via NestJS `ConfigService`.
  - `JWT_SECRET` — HMAC signing secret consumed by `AuthModule` (`JwtModule.registerAsync`, 1-day token expiry).
  - `PORT` — HTTP listener port for `apps/api` (defaults to `3000`).

---

## 2. Database Schema (`packages/shared/src/db/schema.ts`)

### PostgreSQL Enums

| Enum Name | Allowed Values | Usage |
| :--- | :--- | :--- |
| `product_type` | `'tour'`, `'hotel'`, `'transfer'`, `'activity'` | Discriminator on `catalog_items` (TypeScript key: `type`) |
| `user_role` | `'admin'`, `'customer'` | Account role on `users` |
| `booking_status` | `'pending'`, `'confirmed'`, `'cancelled'` | Lifecycle state on `bookings` |
| `payment_status` | `'unpaid'`, `'paid'`, `'refunded'` | Financial state on `bookings` |
| `reservation_status` | `'pending'`, `'confirmed'`, `'cancelled'`, `'abandoned'` | Reserved for planned `reservations` soft-lock table ([ADR-009](decisions.md#adr-009-planned-business-rules-planned--not-yet-implemented)) |

### Entity-Relationship Diagram (Active Core Schema)

The diagram below illustrates the 8 active tables wired to `apps/api` along with their primary/foreign keys, referential actions, and Drizzle ORM cardinalities:

```mermaid
erDiagram
    suppliers ||--o{ catalog_items : "supplies (set null)"
    catalog_items ||--o| tour_details : "extends 1:1 CTI (cascade)"
    catalog_items ||--o{ tour_schedules : "has departures (cascade)"
    catalog_items ||--o{ catalog_item_media : "has media (cascade)"
    catalog_items ||--o{ addons : "offers extras (cascade)"
    users ||--o{ bookings : "places (cascade)"
    tour_schedules ||--o{ bookings : "allocates quota (restrict)"

    suppliers {
        uuid id PK
        varchar name
        text contact_info
        jsonb api_config "dynamic adapter credentials"
        boolean is_active
        timestamp created_at
        timestamp updated_at
    }

    catalog_items {
        uuid id PK
        uuid supplier_id FK "nullable, on delete set null"
        varchar supplier_external_id
        product_type product_type "TS key: type"
        varchar name
        text description
        integer base_price "minor units, default 0"
        boolean is_active
        timestamp created_at
        timestamp updated_at
        timestamp deleted_at "nullable soft delete"
    }

    tour_details {
        uuid id PK
        uuid catalog_item_id FK "unique, on delete cascade"
        integer duration_value
        varchar duration_type
        varchar departure_location
        jsonb metadata "default empty object"
    }

    tour_schedules {
        uuid id PK
        uuid catalog_item_id FK "on delete cascade"
        timestamp start_datetime "string mode"
        timestamp end_datetime "string mode"
        integer quota
        integer dynamic_price "minor units"
        timestamp created_at
        timestamp updated_at
        timestamp deleted_at "nullable soft delete"
    }

    catalog_item_media {
        uuid id PK
        uuid catalog_item_id FK "on delete cascade"
        text media_url "offloaded CDN or S3 URL"
        varchar media_type "default image"
        boolean is_primary "default false"
        integer sort_order "default 0"
    }

    addons {
        uuid id PK
        uuid catalog_item_id FK "on delete cascade"
        varchar name
        text description
        integer price "minor units"
        varchar pricing_type "per_person or per_booking"
        boolean is_active "default true"
    }

    users {
        uuid id PK
        varchar first_name
        varchar last_name
        varchar email UK
        varchar phone
        varchar password_hash "bcrypt 10 rounds"
        varchar auth_provider "default local"
        varchar provider_id
        user_role role "default customer"
        timestamp created_at
        timestamp updated_at
    }

    bookings {
        uuid id PK
        uuid user_id FK "on delete cascade"
        uuid tour_schedule_id FK "on delete restrict"
        integer pax
        integer total_price "minor units, server-computed"
        booking_status status "default pending"
        payment_status payment_status "default unpaid"
        timestamp created_at
        timestamp updated_at
    }
```

### Active Tables (Wired to `apps/api`)

| Table | Purpose & Key Design Details |
| :--- | :--- |
| `suppliers` | Directory of external inventory providers; stores dynamic runtime credentials in `api_config` (`jsonb`). |
| `catalog_items` | Polymorphic product base (`product_type` mapped to TS key `type`) supporting tours, hotels, transfers, and activities with `base_price` in integer minor units, external supplier mapping (`supplier_id`, `supplier_external_id`), and `deleted_at` soft delete. |
| `tour_details` | Class Table Inheritance (CTI) 1:1 extension (`unique` FK `catalog_item_id` with `cascade`) storing `duration_value`, `duration_type`, `departure_location`, and flexible `metadata` (`jsonb`, default `{}`). |
| `tour_schedules` | Concrete tour departures and inventory slots (`start_datetime`, `end_datetime` in timestamp string mode, `quota`, `dynamic_price` in minor units, and `deleted_at` soft delete). |
| `catalog_item_media` | URL-only media references (`media_url`, `media_type` default `'image'`, `is_primary`, `sort_order`) for external CDN / object storage offloading. |
| `addons` | Optional purchasable extras per catalog item (`price` in minor units, `pricing_type`: `'per_person' \| 'per_booking'`, `is_active`). |
| `users` | Authenticated platform accounts with unique `email`, `password_hash`, `auth_provider` (default `'local'`), `provider_id`, and `role` (`'admin' \| 'customer'`, default `'customer'`). |
| `bookings` | Authenticated user bookings linked to `users` (`cascade`) and `tour_schedules` (`restrict`) storing `pax`, server-computed `total_price` (minor units), `status`, and `payment_status`. |

### Reserved / Schema-Ready Tables *(Defined in `schema.ts`, Not Yet Wired to Controllers)*

To prevent destructive migrations in later phases, three forward-looking tables and their Drizzle relations are already modeled in `@ota/shared`, while active B2C workflows currently operate on `users` and `bookings`:

| Table | Planned Purpose & Schema Columns | Target Phase / ADR |
| :--- | :--- | :--- |
| `customers` | Guest checkout and future B2B agency customer profiles (`agent_id` nullable UUID, `source_type`, contact fields). Related 1:N to `reservations`. | Phase 3+ / [ADR-002](decisions.md#adr-002-polymorphic-catalog--class-table-inheritance-with-jsonb) |
| `reservations` | PostgreSQL 10-minute soft-lock holds, cart abandonment tracking (`status` including `'abandoned'`), and seat-weight capacity (`customer_id`, `schedule_id`, `adult_count`, `child_count`, `infant_count`, `expires_at`). Related N:1 to `customers` and `tour_schedules`. | Phase 3–4 / [ADR-009](decisions.md#adr-009-planned-business-rules-planned--not-yet-implemented) |
| `activity_logs` | Centralized operational audit trail (`action`, nullable `user_id`, `entity_type`, `entity_id`, `details` `jsonb`, `created_at`). | Phase 4 |

---

## 3. Core Architectural Patterns

### 3.1 Soft Delete Strategy ([ADR-003](decisions.md#adr-003-soft-delete-for-core-catalog--schedule-records))
Core business entities referenced by historical bookings (`catalog_items` and `tour_schedules`) implement soft deletes via nullable `deleted_at` timestamps.
- `DELETE /tours/:id` and `DELETE /tours/:tourId/schedules/:scheduleId` set `deleted_at = new Date()`.
- All active reads, updates, relational joins (`GET /tours/:id`), and booking lookups enforce `isNull(deleted_at)`.
- Child metadata records (`catalog_item_media`, `addons`) currently use physical hard deletes after validating parent tour status.

### 3.2 Media Storage Offloading & Defensive Parent Verification ([ADR-007](decisions.md#adr-007-media-storage-offloading--defensive-parent-verification))
- Binary media blobs are never stored in PostgreSQL `bytea` columns or served from local NestJS filesystems; `catalog_item_media` persists only external URLs (`media_url`) suitable for S3, Cloudflare R2, or any CDN.
- Every mutation on `TourMediaModule` and `TourAddonModule` executes `ensureTourExists(tourId)` beforehand, verifying that the parent `catalog_items` row exists, has `type = 'tour'`, and has `deleted_at IS NULL`.

### 3.3 Global Input Validation, CORS & OpenAPI
Configured in `apps/api/src/main.ts` and `app.module.ts`:
- **Global `ValidationPipe`:** Registered with `{ whitelist: true, transform: true }`, stripping unexpected payload fields and validating DTOs through `class-validator`.
- **CORS:** Enabled globally via `app.enableCors()`.
- **OpenAPI / Swagger:** Mounted at `/api/docs` with Bearer authentication (`addBearerAuth()`).
- **Database Provider:** A global `DatabaseModule` exports `DATABASE_CONNECTION` (`NodePgDatabase<typeof schema>` backed by `pg.Pool`).

### 3.4 Zero-Trust JWT Authentication ([ADR-006](decisions.md#adr-006-zero-trust-jwt-authentication--identity-derivation))
- `AuthModule` registers `JwtModule.registerAsync({ global: true })` signing `{ sub: user.id, role: user.role }` with a 1-day expiration (`expiresIn: '1d'`).
- Passwords are hashed with `bcrypt` (10 salt rounds) on registration and profile password updates.
- `JwtAuthGuard` verifies `Authorization: Bearer <token>` and binds the decoded payload to `request.user`. It is applied selectively at route/controller level via `@UseGuards(JwtAuthGuard)` rather than as a global `APP_GUARD`.
- `@CurrentUser(field?)` extracts verified claims (`@CurrentUser('sub')`) in controllers so client payloads can never spoof `userId` or escalate `role`.

### 3.5 Raw Integer Minor-Unit Pricing & ACID Booking Integrity ([ADR-004](decisions.md#adr-004-raw-integer-minor-units-for-all-backend-pricing), [ADR-005](decisions.md#adr-005-acid-database-transactions-for-booking--quota-integrity))
- All backend monetary values are stored and exchanged as raw integer minor units (e.g., `12500` for `125.00`).
- `BookingModule` wraps booking creation and cancellation in `db.transaction(...)` (see the sanitized reference implementation in [snippets/booking-transaction-pattern.ts](../snippets/booking-transaction-pattern.ts)):
  - **Create:** Verifies active non-deleted schedule -> verifies `quota >= pax` -> decrements `quota` -> computes `totalPrice = pax * dynamic_price` server-side -> inserts `pending` / `unpaid` booking.
  - **Cancel:** Rejects already-cancelled bookings -> updates status to `cancelled` -> restores `pax` to schedule `quota` *(scheduled to shift to manual admin quota release under [ADR-009](decisions.md#adr-009-planned-business-rules-planned--not-yet-implemented))*.
  - **Concurrency Note:** Row-level `SELECT ... FOR UPDATE` locking is planned for Phase 8 high-concurrency burst hardening.

---

## 4. External Supplier Integration Architecture

Supplier integrations live under `apps/api/src/modules/integration/` and decouple third-party travel APIs behind strict TypeScript contracts (see [snippets/supplier-adapter.ts](../snippets/supplier-adapter.ts)):

- **Universal Adapter Contract (`SupplierAdapter`):** Enforces `fetchCatalog(): Promise<void>` and `fetchAvailability(externalId: string, startDate: string, endDate: string): Promise<AvailabilityResult[]>`.
- **Availability Contract (`AvailabilityResult`):** Standardized DTO carrying `externalId`, `date` (`YYYY-MM-DD`), `price` (integer minor units), `currency`, `quota`, and `isAvailable`.
- **Module Wiring (`IntegrationModule`):** Imports `@nestjs/axios` (`HttpModule`), exposes `IntegrationController` (`POST /integration/test-hotelbeds-catalog`), and provides/exports `HotelbedsAdapterService`.

### Hotelbeds Activities API v3.0 Adapter (`HotelbedsAdapterService`)
1. **Dynamic Credential Lookup:** Queries the `Hotelbeds` row from `suppliers` and validates `api_config` (`{ apiKey, secret }`) via strict runtime type narrowing (zero `any`).
2. **Cryptographic Request Signing:** Computes `X-Signature = SHA-256(apiKey + secret + unixTimestampSeconds)` using Node `crypto`, sent alongside `Api-Key` and `Accept: application/json`.
3. **Catalog Query:** Posts to `https://api.test.hotelbeds.com/activity-api/3.0/activities` filtering by destination `PMI` (`{ type: 'destination', value: 'PMI' }`), dynamic window `from = T+1` to `to = T+31` (tomorrow through tomorrow + 30 days), `language: 'en'`, and `pagination: { itemsPerPage: 25, page: 1 }`.
4. **Resilience & Diagnostics:** Uses RxJS `firstValueFrom` + `catchError` to log complete `error.response.data` diagnostics on upstream failures and gracefully handle HTTP `429 Too Many Requests` via `of(...)`, returning an empty typed response so rate-limit bursts never crash the API process.
5. **Catalog Upsert & Type Standardization ([ADR-008](decisions.md#adr-008-hotelbeds-product-type-standardization-to-tour)):** `mapToCatalogItem` converts `amountsFrom[0].amount` into integer minor units (`Math.round(amount * 100)`), matches existing records by `(supplier_id, supplier_external_id)`, and enforces `type: 'tour'` in **both** `insert` and `update` paths so synced activities appear seamlessly under `GET /tours`.
6. **Availability Sync Status *(Planned)*:** `fetchAvailability(...)` currently returns a typed empty array `[]`; live Hotelbeds availability/schedule synchronization and scheduled Ghost Tour (Quarantine) diff detection are planned for the remainder of Phase 3.

### Hotelbeds Catalog Sync Sequence Diagram

```mermaid
sequenceDiagram
    autonumber
    participant Client as Admin / Operator Trigger
    participant Ctrl as IntegrationController
    participant Svc as HotelbedsAdapterService
    participant DB as PostgreSQL (ota_db)
    participant Crypto as Node crypto (SHA-256)
    participant HB as Hotelbeds Activities API v3.0

    Client->>Ctrl: POST /integration/test-hotelbeds-catalog
    Ctrl->>Svc: fetchCatalog()

    Svc->>DB: SELECT * FROM suppliers WHERE name = 'Hotelbeds'
    DB-->>Svc: supplier row (id, api_config JSONB)
    Note over Svc: Runtime type narrowing validates<br/>api_config as { apiKey, secret } (zero any)

    Svc->>Crypto: SHA-256(apiKey + secret + unixTimestampSeconds)
    Crypto-->>Svc: X-Signature hex digest

    Note over Svc: Build payload: destination='PMI',<br/>from=T+1, to=T+31, language='en',<br/>pagination={ itemsPerPage: 25, page: 1 }

    Svc->>HB: POST /activity-api/3.0/activities<br/>Headers: Api-Key, X-Signature, Accept

    alt HTTP 200 OK
        HB-->>Svc: Activities JSON payload (amountsFrom, code, name, ...)
        loop For each incoming activity
            Note over Svc: mapToCatalogItem():<br/>base_price = Math.round(amountsFrom[0].amount * 100)<br/>force type = 'tour'
            Svc->>DB: Lookup by (supplier_id, supplier_external_id)
            alt Record exists
                Svc->>DB: UPDATE catalog_items SET type='tour', name, base_price, ...
            else New external activity
                Svc->>DB: INSERT INTO catalog_items (type='tour', supplier_id, ...)
            end
        end
        Svc-->>Ctrl: Sync completed
        Ctrl-->>Client: 201 / 200 JSON sync status
    else HTTP 429 Too Many Requests
        HB-->>Svc: 429 Rate Limit Exceeded
        Note over Svc: RxJS catchError logs error.response.data<br/>and returns of(emptyTypedAxiosResponse)<br/>to prevent API crash
        Svc-->>Ctrl: Graceful empty sync result
        Ctrl-->>Client: 200 JSON (non-fatal fallback status)
    else Upstream 4xx / 5xx Failure
        HB-->>Svc: Error response payload
        Note over Svc: RxJS catchError logs full error.response.data<br/>and rethrows error
        Svc-->>Ctrl: Exception propagated
        Ctrl-->>Client: HTTP Error response
    end
```
