# Architecture Decision Records (ADR)

This document records the foundational architectural and domain decisions for the **Online Travel Agency (OTA) Platform**, including rejected alternatives, trade-offs, and explicit delivery status.

| ADR | Title | Status |
| :--- | :--- | :--- |
| [ADR-001](#adr-001-single-tenant--database-per-tenant-isolation) | Single-Tenant / Database-per-Tenant Isolation | Accepted & Implemented |
| [ADR-002](#adr-002-polymorphic-catalog--class-table-inheritance-with-jsonb) | Polymorphic Catalog & Class Table Inheritance with JSONB | Accepted & Implemented |
| [ADR-003](#adr-003-soft-delete-for-core-catalog--schedule-records) | Soft Delete for Core Catalog & Schedule Records | Accepted & Implemented |
| [ADR-004](#adr-004-raw-integer-minor-units-for-all-backend-pricing) | Raw Integer Minor Units for All Backend Pricing | Accepted & Implemented |
| [ADR-005](#adr-005-acid-database-transactions-for-booking--quota-integrity) | ACID Database Transactions for Booking & Quota Integrity | Accepted & Implemented *(hardening planned)* |
| [ADR-006](#adr-006-zero-trust-jwt-authentication--identity-derivation) | Zero-Trust JWT Authentication & Identity Derivation | Accepted & Implemented |
| [ADR-007](#adr-007-media-storage-offloading--defensive-parent-verification) | Media Storage Offloading & Defensive Parent Verification | Accepted & Implemented |
| [ADR-008](#adr-008-hotelbeds-product-type-standardization-to-tour) | Hotelbeds Product-Type Standardization to `tour` | Accepted & Implemented |
| [ADR-009](#adr-009-planned-business-rules-planned--not-yet-implemented) | Planned Business Rules (Seat Weights, Soft-Locks, Manual Quota Release, Quarantine) | **Planned — Not Yet Implemented** |

---

## ADR-001: Single-Tenant / Database-per-Tenant Isolation
- **Status:** Accepted & Implemented
- **Decision:** Run each agency deployment against its own physically isolated PostgreSQL database (no `tenants` table and no `tenant_id` foreign keys in business tables).
- **Rejected Alternative:** Shared multi-tenant database using PostgreSQL Row Level Security (RLS) and mandatory `tenant_id` columns on every table.
- **Rationale:** Physical isolation eliminates cross-tenant data leakage risk, simplifies Drizzle queries and migrations, improves predictable query performance, and aligns with agency-level compliance requirements.

---

## ADR-002: Polymorphic Catalog & Class Table Inheritance with JSONB
- **Status:** Accepted & Implemented
- **Decision:** Store all sellable products in a unified `catalog_items` table distinguished by `product_type`, extend vertical-specific attributes via 1:1 detail tables (`tour_details` with a `metadata` `jsonb` column), and reserve B2B extension columns (`agent_id`, `source_type` on `customers`) in the schema.
- **Rejected Alternative:** Separate standalone top-level tables (`tours`, `hotels`, `transfers`) with duplicated catalog, pricing, media, addon, and supplier columns.
- **Rationale:** A polymorphic base enables shared media, addons, supplier references, and search/checkout pipelines across verticals while `tour_details` + `JSONB` accommodates heterogeneous tour attributes without frequent schema churn.

---

## ADR-003: Soft Delete for Core Catalog & Schedule Records
- **Status:** Accepted & Implemented
- **Decision:** Use nullable `deleted_at` timestamps on `catalog_items` and `tour_schedules`, and enforce `isNull(deleted_at)` on all active read, update, and join queries. Child metadata rows (`catalog_item_media`, `addons`) currently use hard delete.
- **Rejected Alternative:** Physical `DELETE` statements on tours and tour schedules.
- **Rationale:** Preserves historical referential integrity for existing bookings, financial reporting, and audit trails while hiding retired products and schedules from public endpoints.

---

## ADR-004: Raw Integer Minor Units for All Backend Pricing
- **Status:** Accepted & Implemented
- **Decision:** Store and return all monetary values (`base_price`, `dynamic_price`, `addons.price`, `bookings.total_price`, `AvailabilityResult.price`) as raw integer minor units (e.g., cents / kuruş). Delegate currency symbol and locale formatting exclusively to frontend clients.
- **Rejected Alternative:** Floating-point decimals or pre-formatted currency strings (e.g., `"1.500 EUR"` or `"1.500 TL"`) returned by backend APIs.
- **Rationale:** Eliminates IEEE-754 floating-point rounding bugs in financial calculations and keeps API responses locale-agnostic for storefronts, admin dashboards, and external consumers.

---

## ADR-005: ACID Database Transactions for Booking & Quota Integrity
- **Status:** Accepted & Implemented *(Row-level `FOR UPDATE` locking planned for high-concurrency hardening)*
- **Decision:** Wrap booking creation (quota check, quota decrement, server-side `totalPrice` calculation, booking insert) and cancellation inside PostgreSQL ACID transactions (`db.transaction(...)`).
- **Rejected Alternative:** Sequential non-transactional queries or client-computed total prices.
- **Rationale:** Guarantees atomic rollback on partial failures, prevents negative inventory under basic overbooking scenarios, and prevents client-side price tampering.

---

## ADR-006: Zero-Trust JWT Authentication & Identity Derivation
- **Status:** Accepted & Implemented
- **Decision:** Authenticate users via `bcrypt`-hashed passwords and signed JWT Bearer tokens verified by `JwtAuthGuard`. Extract actor identity exclusively from verified token claims via `@CurrentUser('sub')`. Strictly forbid accepting `userId` or `role` in client DTOs.
- **Rejected Alternative:** Accepting `userId` or `role` from request payloads or session cookies managed in client state.
- **Rationale:** Prevents privilege escalation and horizontal IDOR attacks by ensuring authenticated endpoints trust only cryptographically verified JWT claims.

---

## ADR-007: Media Storage Offloading & Defensive Parent Verification
- **Status:** Accepted & Implemented
- **Decision:** Store only external URLs (`media_url`) in `catalog_item_media` rather than binary blobs in PostgreSQL or local API disks. Validate parent tour existence and active status (`ensureTourExists`) before mutating child `media` or `addons` records.
- **Rejected Alternative:** Storing uploaded image/video binaries in PostgreSQL `bytea` columns or serving local uploads directly from NestJS without parent validation.
- **Rationale:** Keeps the database lean and scalable for CDN/object storage (e.g., S3/Cloudflare R2) while preventing orphaned or cross-type child mutations on soft-deleted or non-tour catalog items.

---

## ADR-008: Hotelbeds Product-Type Standardization to `tour`
- **Status:** Accepted & Implemented
- **Decision:** Map incoming Hotelbeds Activities API items to `type: 'tour'` in both the `insert` and `update` (upsert) paths of `HotelbedsAdapterService.mapToCatalogItem`.
- **Rejected Alternative:** Storing Hotelbeds items as `type: 'activity'` and duplicating or widening `TourService` filters across multiple endpoints.
- **Rationale:** Ensures externally synced Hotelbeds experiences flow seamlessly into the platform's core tour catalog (`GET /tours`, detail pages, and future booking pipelines) and automatically normalizes any previously synced `'activity'` rows on the next sync.

---

## ADR-009: Planned Business Rules *(Planned — Not Yet Implemented)*
- **Status:** Planned — Not Yet Implemented
- **Decision:** Upcoming core reservation and supplier-sync hardening will implement the following domain rules:
  1. **Seat-Weight Capacity:** Compute physical seat occupancy as `Adult = 1`, `Child = 1`, `Infant = 0` (lap infant) using `reservations` passenger count columns.
  2. **PostgreSQL 10-Minute Soft-Lock & Cart Abandonment:** Hold pending checkout slots in PostgreSQL (`status: 'pending'`, `expires_at = now + 10 min`) and compute dynamic availability via SQL (`total_quota - active_pending - confirmed`). Expired pending rows transition to `status: 'abandoned'` rather than being deleted.
  3. **Manual Admin Quota Release on Cancellation/Refund:** Cancelled or refunded bookings will **not** automatically return quota to inventory; quota release will require explicit admin approval (replacing the current automatic quota restoration in `BookingService.cancelBooking`).
  4. **Ghost Tour (Quarantine) Detection:** Scheduled supplier syncs will diff incoming external IDs against stored `supplier_external_id` records and quarantine/deactivate missing supplier items rather than silently leaving stale tours bookable.
- **Rejected Alternative:** Introducing Redis or RabbitMQ for v1 cart holds/queues; deleting expired carts; auto-releasing cancelled inventory without agency review.
- **Rationale:** Keeps v1 operational complexity minimal (PostgreSQL-only state), preserves abandoned-cart analytics for retargeting, gives agencies operational control over refunds/re-inventorying, and protects customers from booking discontinued third-party tours.
