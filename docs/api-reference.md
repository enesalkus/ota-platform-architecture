# API Surface & Security Model

The **OTA Platform** backend (`apps/api`) exposes a modular NestJS 10 REST API documented interactively via OpenAPI / Swagger at `/api/docs`.

---

## 1. Security & Validation Architecture

### Global Pipeline & OpenAPI
- **Global `ValidationPipe`:** Registered with `{ whitelist: true, transform: true }`, stripping unexpected fields from incoming request bodies and enforcing `class-validator` DTO rules before handlers execute.
- **CORS:** Enabled globally (`app.enableCors()`).
- **Swagger / OpenAPI:** Mounted at `/api/docs` with Bearer token authentication enabled (`addBearerAuth()`).

### Zero-Trust JWT Authentication ([ADR-006](decisions.md#adr-006-zero-trust-jwt-authentication--identity-derivation))
- **Password Storage:** Local passwords are salted and hashed with `bcrypt` (10 rounds) on registration and profile updates. `password_hash` is never returned in API responses.
- **Token Issuance:** `AuthModule` configures `JwtModule.registerAsync({ global: true })` signing `{ sub: user.id, role: user.role }` with a 1-day expiration (`expiresIn: '1d'`).
- **Route Protection (`JwtAuthGuard`):** Validates `Authorization: Bearer <token>` and binds verified claims to `request.user`. Applied selectively at the controller or route level via `@UseGuards(JwtAuthGuard)` (not registered as a global `APP_GUARD`).
- **Claim Extraction (`@CurrentUser()`):** Custom parameter decorator extracting verified JWT claims (e.g., `@CurrentUser('sub')`). Client DTOs strictly exclude `userId` and `role` to eliminate horizontal IDOR and privilege-escalation vectors.

> [!IMPORTANT]
> **Planned Admin RBAC (Phase 3 Remaining):** Role-based access control distinguishing `admin` vs. `customer` on catalog, schedule, media, addon, and integration mutation endpoints is currently **planned**. Those administrative endpoints are marked *(Admin RBAC planned)* in the matrix below.

---

## 2. Endpoint Matrix

### `Auth` (`AuthModule`)
| Method & Route | Auth (`JwtAuthGuard`) | Behavior & Notes |
| :--- | :--- | :--- |
| `POST /auth/register` | Public | Registers a local account (`bcrypt`, 10 rounds). Rejects duplicate email (`400`). `RegisterDto` excludes `role`. |
| `POST /auth/login` | Public | Verifies credentials and returns `{ access_token, user }`. |
| `GET /auth/me` | Protected | Returns authenticated user profile (`password_hash` omitted). |
| `PATCH /auth/profile` | Protected | Updates `firstName`, `lastName`, `phone`, and/or re-hashes `password`. |

### `Tours` (`TourModule`)
| Method & Route | Auth (`JwtAuthGuard`) | Behavior & Notes |
| :--- | :--- | :--- |
| `GET /tours` | Public | Lists active tours (`type = 'tour'`, `deleted_at IS NULL`) with `details`, `media` (ordered by `sort_order ASC`), and `addons`. |
| `GET /tours/:id` | Public | Returns an active tour with non-deleted `schedules`, `details`, sorted `media`, and `addons` (`404` if missing). |
| `POST /tours` | Public *(Admin RBAC planned)* | Runs an ACID transaction creating `catalog_items` (forces `type: 'tour'`) and 1:1 `tour_details`. |
| `PATCH /tours/:id` | Public *(Admin RBAC planned)* | Updates `catalog_items` scoped by `id`, `type = 'tour'`, and `deleted_at IS NULL`. |
| `DELETE /tours/:id` | Public *(Admin RBAC planned)* | Soft-deletes tour (`deleted_at = new Date()`). |

### `Tour Schedules` (`TourScheduleModule`)
| Method & Route | Auth (`JwtAuthGuard`) | Behavior & Notes |
| :--- | :--- | :--- |
| `GET /tours/:tourId/schedules` | Public | Lists active (`deleted_at IS NULL`) schedules for `tourId`. |
| `POST /tours/:tourId/schedules` | Public *(Admin RBAC planned)* | Creates a schedule (`start_datetime`, `end_datetime`, `quota >= 1`, `dynamic_price` in minor units). |
| `PATCH /tours/:tourId/schedules/:scheduleId` | Public *(Admin RBAC planned)* | Updates schedule scoped by `scheduleId`, `tourId`, and `deleted_at IS NULL`. |
| `DELETE /tours/:tourId/schedules/:scheduleId` | Public *(Admin RBAC planned)* | Soft-deletes schedule (`deleted_at = new Date()`). |

### `Tour Media` (`TourMediaModule`)
| Method & Route | Auth (`JwtAuthGuard`) | Behavior & Notes |
| :--- | :--- | :--- |
| `POST /tours/:tourId/media` | Public *(Admin RBAC planned)* | Executes `ensureTourExists(tourId)` and inserts a URL-only media record (`image` \| `video`, `sort_order`). |
| `PATCH /tours/:tourId/media/:mediaId` | Public *(Admin RBAC planned)* | Executes `ensureTourExists(tourId)` and updates media metadata scoped to `tourId`. |
| `DELETE /tours/:tourId/media/:mediaId` | Public *(Admin RBAC planned)* | Executes `ensureTourExists(tourId)` and permanently deletes the media row. |

### `Tour Addons` (`TourAddonModule`)
| Method & Route | Auth (`JwtAuthGuard`) | Behavior & Notes |
| :--- | :--- | :--- |
| `POST /tours/:tourId/addons` | Public *(Admin RBAC planned)* | Executes `ensureTourExists(tourId)` and inserts an addon (`price` in minor units, `per_person` \| `per_booking`). |
| `PATCH /tours/:tourId/addons/:addonId` | Public *(Admin RBAC planned)* | Executes `ensureTourExists(tourId)` and updates addon metadata scoped to `tourId`. |
| `DELETE /tours/:tourId/addons/:addonId` | Public *(Admin RBAC planned)* | Executes `ensureTourExists(tourId)` and permanently deletes the addon row. |

### `Bookings` (`BookingModule`)
| Method & Route | Auth (`JwtAuthGuard`) | Behavior & Notes |
| :--- | :--- | :--- |
| `POST /bookings` | Protected *(Controller-level)* | Derives `userId` via `@CurrentUser('sub')`. ACID transaction: verifies active schedule, checks `quota >= pax`, decrements quota, computes `totalPrice = pax * dynamic_price`, inserts `pending`/`unpaid` booking. |
| `PATCH /bookings/:id/cancel` | Protected *(Controller-level)* | ACID transaction: rejects duplicate cancellations, marks booking `cancelled`, and restores `pax` to schedule `quota` *(manual admin release planned per [ADR-009](decisions.md#adr-009-planned-business-rules-planned--not-yet-implemented))*. |
| `GET /bookings/my-bookings` | Protected *(Controller-level)* | Returns authenticated user's bookings (`createdAt DESC`) joined with `schedule` and `catalogItem`. |

### `Integrations` (`IntegrationModule`)
| Method & Route | Auth (`JwtAuthGuard`) | Behavior & Notes |
| :--- | :--- | :--- |
| `POST /integration/test-hotelbeds-catalog` | Public *(Admin RBAC planned)* | Triggers `HotelbedsAdapterService.fetchCatalog()` and returns sync status JSON. |

---

## 3. Sanitized Payload Examples

All monetary fields below are expressed in **raw integer minor units** ([ADR-004](decisions.md#adr-004-raw-integer-minor-units-for-all-backend-pricing))—for example, `12500` represents `125.00` in the agency's configured currency.

### 3.1 Create Tour (`POST /tours`)

Creates both the polymorphic `catalog_items` base record (enforcing `type: "tour"`) and its 1:1 `tour_details` record inside a single ACID transaction.

**Request:**
```json
{
  "name": "Cappadocia Sunrise Balloon & Valley Tour",
  "description": "Guided sunrise flight experience followed by a full-day valley itinerary.",
  "basePrice": 18500,
  "durationValue": 6,
  "durationType": "hours",
  "departureLocation": "Goreme Center",
  "metadata": {
    "difficulty": "easy",
    "languages": ["en", "de"],
    "pickupIncluded": true
  }
}
```

**Response (`201 Created`):**
```json
{
  "id": "8c2f4b10-5c12-4e7a-9b34-1d9e0f23a456",
  "supplierId": null,
  "supplierExternalId": null,
  "type": "tour",
  "name": "Cappadocia Sunrise Balloon & Valley Tour",
  "description": "Guided sunrise flight experience followed by a full-day valley itinerary.",
  "basePrice": 18500,
  "isActive": true,
  "createdAt": "2026-05-01T08:30:00.000Z",
  "updatedAt": "2026-05-01T08:30:00.000Z",
  "deletedAt": null,
  "details": {
    "id": "1a9d6e22-7b41-4a9c-8e11-2b4f9c71d890",
    "catalogItemId": "8c2f4b10-5c12-4e7a-9b34-1d9e0f23a456",
    "durationValue": 6,
    "durationType": "hours",
    "departureLocation": "Goreme Center",
    "metadata": {
      "difficulty": "easy",
      "languages": ["en", "de"],
      "pickupIncluded": true
    }
  }
}
```

### 3.2 Retrieve Tour with Relations (`GET /tours/:id`)

Returns the active tour joined with `details`, active (`deleted_at IS NULL`) `schedules`, URL-offloaded `media` sorted by `sortOrder ASC`, and purchasable `addons`.

**Response (`200 OK`):**
```json
{
  "id": "8c2f4b10-5c12-4e7a-9b34-1d9e0f23a456",
  "supplierId": null,
  "supplierExternalId": null,
  "type": "tour",
  "name": "Cappadocia Sunrise Balloon & Valley Tour",
  "description": "Guided sunrise flight experience followed by a full-day valley itinerary.",
  "basePrice": 18500,
  "isActive": true,
  "details": {
    "id": "1a9d6e22-7b41-4a9c-8e11-2b4f9c71d890",
    "catalogItemId": "8c2f4b10-5c12-4e7a-9b34-1d9e0f23a456",
    "durationValue": 6,
    "durationType": "hours",
    "departureLocation": "Goreme Center",
    "metadata": {
      "difficulty": "easy",
      "languages": ["en", "de"],
      "pickupIncluded": true
    }
  },
  "schedules": [
    {
      "id": "4e7b9a31-2f10-4c6d-8a15-9c3d1e45f678",
      "catalogItemId": "8c2f4b10-5c12-4e7a-9b34-1d9e0f23a456",
      "startDatetime": "2026-06-15 05:00:00",
      "endDatetime": "2026-06-15 11:00:00",
      "quota": 14,
      "dynamicPrice": 19500,
      "deletedAt": null
    }
  ],
  "media": [
    {
      "id": "7f3c2d44-1e88-4b5a-9d01-6a2b3c4d5e6f",
      "catalogItemId": "8c2f4b10-5c12-4e7a-9b34-1d9e0f23a456",
      "mediaUrl": "https://cdn.example-ota.com/tours/cappadocia-sunrise-hero.webp",
      "mediaType": "image",
      "isPrimary": true,
      "sortOrder": 0
    }
  ],
  "addons": [
    {
      "id": "9a1e5b77-6c23-4f8b-a123-4d5e6f7a8b9c",
      "catalogItemId": "8c2f4b10-5c12-4e7a-9b34-1d9e0f23a456",
      "name": "Private Hotel Transfer",
      "description": "Round-trip private minivan transfer from hotel lobby.",
      "price": 4500,
      "pricingType": "per_booking",
      "isActive": true
    }
  ]
}
```

### 3.3 Create Booking (`POST /bookings`)

Demonstrates Zero-Trust identity derivation (`userId` extracted from the verified Bearer JWT `sub` claim) and server-side minor-unit pricing (`2 * 19500 = 39000`). Neither `userId` nor `totalPrice` is accepted from the client payload.

**Request (`Authorization: Bearer <jwt_token>`):**
```json
{
  "tourScheduleId": "4e7b9a31-2f10-4c6d-8a15-9c3d1e45f678",
  "pax": 2
}
```

**Response (`201 Created`):**
```json
{
  "id": "b6d8e120-9a43-4d7c-b210-3f4e5a6b7c8d",
  "userId": "3c5a7e91-8b24-4f1d-9c6e-0a1b2c3d4e5f",
  "tourScheduleId": "4e7b9a31-2f10-4c6d-8a15-9c3d1e45f678",
  "pax": 2,
  "totalPrice": 39000,
  "status": "pending",
  "paymentStatus": "unpaid",
  "createdAt": "2026-05-12T14:22:10.000Z",
  "updatedAt": "2026-05-12T14:22:10.000Z"
}
```

---

## 4. OpenAPI Visual Previews

Interactive Swagger documentation screenshots (`/api/docs`) and endpoint preview captures will be added to [`assets/`](../assets/) as visual milestones are finalized.
