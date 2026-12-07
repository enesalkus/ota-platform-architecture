# Product Roadmap

An 8-phase engineering roadmap tracking delivered capabilities versus planned platform milestones.

**Status Legend:** `[x]` Completed | `[-]` In Progress | `[ ]` Planned

| Phase | Milestone | Status |
| :---: | :--- | :--- |
| **1** | Advanced Product & Catalog Engine | Completed (`[x]`) |
| **2** | Smart Booking & Quota Management | Completed (`[x]`) |
| **3** | Customer Portal & Supplier (API) Integrations | In Progress (`[-]`) |
| **4** | Automation, Notifications & Dynamic PDF Ticketing | Planned (`[ ]`) |
| **5** | E-Commerce Storefront (Next.js SSR) | Planned (`[ ]`) |
| **6** | Central Admin Dashboard (Vite / React) | Planned (`[ ]`) |
| **7** | Finance, Virtual POS & Payment Integrations | Planned (`[ ]`) |
| **8** | QA, Security / Load Testing & Isolated Production Deployment | Planned (`[ ]`) |

---

## [x] Phase 1: Advanced Product & Catalog Engine
- `[x]` Turborepo + `pnpm` monorepo setup (`apps/api`, `apps/storefront`, `apps/admin`, `packages/shared` as `@ota/shared`) and containerized local PostgreSQL 15 (`ota_db`).
- `[x]` Single-tenant Drizzle ORM schema with polymorphic `catalog_items`, Class Table Inheritance (`tour_details` + `JSONB` metadata), `tour_schedules`, `catalog_item_media`, `addons`, and soft deletes (`deleted_at`).
- `[x]` Full CRUD APIs for Tours, Schedules, Media (URL-offloaded), and Addons with global `ValidationPipe` and OpenAPI / Swagger (`/api/docs`).

## [x] Phase 2: Smart Booking & Quota Management
- `[x]` `bookings` table (`pax`, integer minor-unit `total_price`, `status`, `payment_status`) and `BookingModule`.
- `[x]` ACID transaction-backed booking creation with overbooking quota verification and server-side total price calculation.
- `[x]` Booking cancellation transaction with quota restoration and authenticated user booking history (`GET /bookings/my-bookings`).

## [-] Phase 3: Customer Portal & Supplier (API) Integrations
- `[x]` Zero-Trust B2C Auth (`POST /auth/register`, `POST /auth/login`, `GET /auth/me`, `PATCH /auth/profile`), `bcrypt` hashing, `JwtAuthGuard`, `@CurrentUser()`, and controller-level JWT protection on `BookingController`.
- `[x]` Universal `SupplierAdapter` interface, strict `AvailabilityResult` contract, `IntegrationModule`, and `IntegrationController` (`POST /integration/test-hotelbeds-catalog`).
- `[x]` `HotelbedsAdapterService` with SHA-256 `X-Signature` signing, dynamic `suppliers.api_config` lookup with runtime type narrowing, `POST /activities` (`PMI` sandbox filter, dynamic `T+1`..`T+31` window), RxJS HTTP `429` rate-limit fallback, full error response logging, and `type: 'tour'` insert/upsert standardization.
- `[ ]` Live `fetchAvailability` implementation for Hotelbeds and automated schedule/quota synchronization.
- `[ ]` Scheduled background catalog sync and Ghost Tour (Quarantine) diff detection.
- `[ ]` Role-based access control (`admin` vs. `customer`) on catalog/integration mutation endpoints and [ADR-009](decisions.md#adr-009-planned-business-rules-planned--not-yet-implemented) business rules (seat-weight capacity, PostgreSQL 10-minute soft-lock, and manual admin cancellation quota approval).

## [ ] Phase 4: Automation, Notifications & Dynamic PDF Ticketing
- `[ ]` Transactional Email/SMS notification pipelines (booking confirmation, cancellation, departure reminders).
- `[ ]` Dynamic PDF voucher and draft invoice generation.
- `[ ]` Centralized `activity_logs` audit trail wiring and automated cart-abandonment status transitions (`pending` -> `abandoned`).

## [ ] Phase 5: E-Commerce Storefront (Next.js SSR)
- `[ ]` SEO-first, strictly Server-Side Rendered (SSR) customer storefront in `apps/storefront` using Next.js, Functional Components, and Tailwind CSS.
- `[ ]` Tour discovery, detail pages with schedules/media/addons, customer authentication portal, and booking checkout flow.

## [ ] Phase 6: Central Admin Dashboard (Vite / React)
- `[ ]` Agency management UI in `apps/admin` using Vite, React Functional Components, and Tailwind CSS.
- `[ ]` Catalog, schedule, media, and addon CRUD management, booking operations, manual cancellation quota approval, and external supplier sync controls.

## [ ] Phase 7: Finance, Virtual POS & Payment Integrations
- `[ ]` Payment gateway integrations (Iyzico / Stripe) with 3D Secure flows and webhook reconciliation.
- `[ ]` Automated `payment_status` lifecycle transitions (`unpaid` -> `paid` -> `refunded`) and financial reporting.

## [ ] Phase 8: QA, Security / Load Testing & Isolated Production Deployment
- `[ ]` End-to-end QA, security hardening, and concurrency/load testing (including row-level `FOR UPDATE` locking under burst booking traffic).
- `[ ]` Repeatable database-per-tenant production provisioning, monitoring, automated backups, and CI/CD pipelines.
