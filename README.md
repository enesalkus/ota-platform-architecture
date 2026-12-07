# Online Travel Agency (OTA) Platform — System Architecture

A modular, commercial Online Travel Agency (OTA) & travel e-commerce platform engineered for physical tenant isolation, polymorphic multi-vertical catalog management, ACID quota integrity, and resilient third-party supplier connectivity.

> [!NOTE]
> **Proprietary Source Notice:** The production source code for this platform is commercial and kept in a private repository. This public repository serves as an architectural showcase and technical case study documenting the system design, Architecture Decision Records (ADRs), database schema, API contracts, product roadmap, and sanitized TypeScript reference patterns.

---

## Executive Overview

The **OTA Platform** powers travel agencies with an isolated backend core built on **NestJS 10**, **PostgreSQL 15**, and **Drizzle ORM** inside a **Turborepo + pnpm** monorepo. Rather than coupling agencies in a shared multi-tenant database, each deployment operates against a dedicated PostgreSQL database while sharing a strictly typed schema package (`@ota/shared`).

**Current Delivery Stage:** Core backend foundation, catalog CRUD engine, ACID booking & quota management, Zero-Trust B2C JWT authentication, and the Hotelbeds Activities API v3.0 catalog sync adapter (**Phases 1–3 core**) are **implemented**. Live supplier availability sync, Admin RBAC, reserved soft-lock business rules (ADR-009), SSR Storefront, Admin Dashboard, and Payment Gateways (**remaining Phase 3 & Phases 4–8**) are **planned**.

---

## Tech Stack Summary

| Layer | Technology | Role & Status |
| :--- | :--- | :--- |
| **Monorepo & Tooling** | Turborepo + `pnpm` (`pnpm@9.0.0`), Node `>=18` | Workspace orchestration (`apps/api`, `packages/shared`, scaffolded `apps/storefront` & `apps/admin`) — **Implemented** |
| **Backend Core** | NestJS 10, RxJS, `@nestjs/axios`, OpenAPI / Swagger | Modular REST API, DTO validation, JWT auth, supplier adapters (`/api/docs`) — **Implemented** |
| **Language** | TypeScript (Strict Mode, zero `any`) | End-to-end type safety across API modules, DTOs, and Drizzle schema inference — **Implemented** |
| **Database** | PostgreSQL 15 (`postgres:15-alpine`) | Physically isolated Database-per-Tenant relational persistence — **Implemented** |
| **ORM & Migrations** | Drizzle ORM (`drizzle-orm`, `drizzle-kit`, `pg`) | Type-safe SQL schema, relations, ACID transactions, and migration tooling (`@ota/shared`) — **Implemented** |
| **Customer Storefront** | Next.js (Mandatory SSR) + Tailwind CSS | SEO-first server-rendered booking storefront (`apps/storefront`) — **Planned (Phase 5)** |
| **Admin Dashboard** | Vite + React (Functional Components) + Tailwind CSS | Agency catalog, booking, quota, and supplier operations console (`apps/admin`) — **Planned (Phase 6)** |

---

## High-Level System Architecture

```mermaid
flowchart TB
    subgraph Clients["Client Applications (Planned — Phases 5 & 6)"]
        SF["Storefront<br/>Next.js (SSR) + Tailwind CSS"]
        AD["Admin Dashboard<br/>Vite / React + Tailwind CSS"]
    end

    subgraph Backend["NestJS 10 API Core (Implemented — apps/api)"]
        GW["HTTP Layer<br/>CORS • ValidationPipe • Swagger (/api/docs)"]
        AUTH["AuthModule<br/>bcrypt • JWT (1d) • JwtAuthGuard • @CurrentUser"]
        CAT["Catalog Modules<br/>Tours • Schedules • Media • Addons"]
        BOOK["BookingModule<br/>ACID Quota & Pricing Engine"]
        INT["IntegrationModule<br/>SupplierAdapter • HotelbedsAdapterService"]
    end

    subgraph Shared["Shared Contract (@ota/shared)"]
        SCHEMA["Drizzle ORM Schema & Relations<br/>Type-Safe Models & Enums"]
    end

    subgraph Data["Data & Media Layer"]
        DB[("PostgreSQL 15<br/>Database-per-Tenant (ota_db)<br/>Physical Agency Isolation")]
        CDN["External CDN / Object Storage<br/>URL-Only Media Offloading"]
    end

    subgraph External["External Suppliers"]
        HB["Hotelbeds Activities API v3.0<br/>SHA-256 X-Signature • RxJS 429 Fallback"]
    end

    SF -- "HTTPS / REST + Bearer JWT" --> GW
    AD -- "HTTPS / REST + Bearer JWT" --> GW

    GW --> AUTH
    GW --> CAT
    GW --> BOOK
    GW --> INT

    AUTH -. "uses" .-> SCHEMA
    CAT -. "uses" .-> SCHEMA
    BOOK -. "uses" .-> SCHEMA
    INT -. "uses" .-> SCHEMA

    AUTH --> DB
    CAT --> DB
    BOOK -- "ACID Transactions" --> DB
    INT -- "api_config Lookup & Upsert" --> DB

    CAT -. "stores external URLs" .-> CDN
    INT -- "POST /activities (HTTPS)" --> HB
```

---

## Key Engineering Highlights

1. **Database-per-Tenant Physical Isolation ([ADR-001](docs/decisions.md#adr-001-single-tenant--database-per-tenant-isolation))**
   Every agency runs against its own dedicated PostgreSQL 15 instance with zero shared `tenant_id` columns or RLS overhead—eliminating cross-tenant leakage risk while keeping queries, migrations, and compliance boundaries clean.

2. **Polymorphic Catalog & Class Table Inheritance ([ADR-002](docs/decisions.md#adr-002-polymorphic-catalog--class-table-inheritance-with-jsonb))**
   All sellable travel products share a unified `catalog_items` base (`tour`, `hotel`, `transfer`, `activity`), extended 1:1 via vertical-specific detail tables (`tour_details` + `JSONB` metadata). Shared media, addons, schedules, and supplier foreign keys operate consistently across product types.

3. **ACID Overbooking Protection & Server-Side Pricing ([ADR-005](docs/decisions.md#adr-005-acid-database-transactions-for-booking--quota-integrity))**
   Booking creation and cancellation execute inside PostgreSQL ACID transactions (`db.transaction(...)`). Active schedule lookup, `quota >= pax` validation, quota decrement, and `totalPrice = pax * dynamic_price` computation happen atomically on the server—preventing negative inventory and client price tampering. Row-level `FOR UPDATE` locking is scheduled for high-concurrency hardening.

4. **Zero-Trust JWT Authentication ([ADR-006](docs/decisions.md#adr-006-zero-trust-jwt-authentication--identity-derivation))**
   Credentials are hashed with `bcrypt` (10 rounds) and authenticated via 1-day signed JWT Bearer tokens verified by `JwtAuthGuard`. Protected handlers derive actor identity solely from verified claims via `@CurrentUser('sub')`; client DTOs strip unknown fields globally (`ValidationPipe`) and forbid `userId` or `role` injection.

5. **Raw Integer Minor-Unit Pricing ([ADR-004](docs/decisions.md#adr-004-raw-integer-minor-units-for-all-backend-pricing))**
   Every monetary field (`base_price`, `dynamic_price`, `addons.price`, `bookings.total_price`, `AvailabilityResult.price`) is stored and returned as a raw integer in minor currency units (e.g., cents). This eliminates IEEE-754 floating-point drift and delegates currency/locale formatting strictly to frontend clients.

6. **Resilient External Supplier Integration ([ADR-008](docs/decisions.md#adr-008-hotelbeds-product-type-standardization-to-tour))**
   External connectivity is abstracted behind a zero-`any` `SupplierAdapter` interface. The Hotelbeds Activities API v3.0 adapter loads credentials dynamically from `suppliers.api_config` using runtime type narrowing, signs requests with SHA-256 `X-Signature`, guards against HTTP `429 Too Many Requests` via RxJS `catchError` + `of(...)` fallback, and standardizes synced activities as `type: 'tour'` across both insert and update paths.

---

## Documentation & Reference Navigation

| File | Description |
| :--- | :--- |
| [docs/architecture.md](docs/architecture.md) | Monorepo layout, Database-per-Tenant isolation, full Mermaid ER diagram, core patterns, and Hotelbeds integration sequence diagram |
| [docs/decisions.md](docs/decisions.md) | Complete Architecture Decision Records (`ADR-001` through `ADR-009`), explicitly separating implemented vs. planned decisions |
| [docs/api-reference.md](docs/api-reference.md) | Zero-Trust JWT security model, grouped REST endpoint matrix, RBAC status, and sanitized JSON request/response payloads |
| [docs/roadmap.md](docs/roadmap.md) | Transparent 8-phase product delivery roadmap (`[x]` Completed, `[-]` In Progress, `[ ]` Planned) |
| [snippets/supplier-adapter.ts](snippets/supplier-adapter.ts) | Strict, zero-`any` TypeScript contracts (`SupplierAdapter` and `AvailabilityResult`) for supplier integrations |
| [snippets/booking-transaction-pattern.ts](snippets/booking-transaction-pattern.ts) | Sanitized reference pattern illustrating the ACID booking transaction flow and server-side minor-unit pricing |

---

## Visual Assets & API Previews

The [`assets/`](assets/) directory is reserved for visual documentation artifacts—including OpenAPI / Swagger (`/api/docs`) screenshots, exported architecture visuals, and upcoming Storefront / Admin UI previews as Phases 5–6 are delivered.
