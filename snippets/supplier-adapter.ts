/**
 * Universal External Supplier Integration Contracts
 *
 * Reference interfaces decoupling third-party travel inventory providers
 * (e.g., Hotelbeds Activities API v3.0) from the OTA Platform catalog
 * and scheduling domain.
 *
 * Architectural guarantees:
 * - Zero `any` across adapter boundaries (strict TypeScript).
 * - All monetary amounts are exchanged in raw integer minor units (ADR-004).
 * - Supplier-specific authentication, pagination, and HTTP 429 rate-limit
 *   handling remain encapsulated inside each concrete adapter implementation.
 */

/**
 * Standardized per-date availability and pricing snapshot returned by an
 * external supplier adapter.
 */
export interface AvailabilityResult {
  /** Supplier-assigned unique product or activity identifier. */
  externalId: string;

  /** Calendar date formatted strictly as ISO-8601 `YYYY-MM-DD`. */
  date: string;

  /** Unit price in raw integer minor currency units (e.g., `12500` = `125.00`). */
  price: number;

  /** ISO-4217 currency code reported by the supplier (e.g., `"EUR"`, `"USD"`). */
  currency: string;

  /** Remaining bookable capacity for the given date. */
  quota: number;

  /** Whether the external product is currently open for booking on `date`. */
  isAvailable: boolean;
}

/**
 * Provider-agnostic contract implemented by every external supplier adapter.
 */
export interface SupplierAdapter {
  /**
   * Fetches product catalog data from the external supplier, normalizes
   * pricing into integer minor units, and upserts active records into
   * `catalog_items` (standardizing synced activities as `type: 'tour'`).
   */
  fetchCatalog(): Promise<void>;

  /**
   * Queries live date-range availability and dynamic pricing for a single
   * external catalog item.
   *
   * @param externalId - Supplier-native product identifier (`supplier_external_id`).
   * @param startDate - Inclusive range start in `YYYY-MM-DD` format.
   * @param endDate - Inclusive range end in `YYYY-MM-DD` format.
   * @returns Normalized availability entries ordered by departure date.
   */
  fetchAvailability(
    externalId: string,
    startDate: string,
    endDate: string,
  ): Promise<AvailabilityResult[]>;
}
