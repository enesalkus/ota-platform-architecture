/**
 * Sanitized ACID Booking Transaction Reference Pattern
 *
 * Illustrates the transactional booking workflow enforced in the OTA Platform
 * without exposing proprietary service code or ORM internals.
 *
 * Architectural guarantees illustrated:
 * - ADR-003 (Soft Delete): Only active schedules (`deletedAt === null`) can be booked.
 * - ADR-004 (Minor-Unit Pricing): `dynamicPrice` and `totalPrice` are raw integers.
 * - ADR-005 (ACID Integrity): Lookup, quota check, decrement, and insert run inside
 *   a single PostgreSQL transaction (row-level `FOR UPDATE` locking planned for
 *   high-concurrency burst hardening in Phase 8).
 * - ADR-006 (Zero-Trust Identity): `authenticatedUserId` is extracted solely from
 *   the verified JWT `sub` claim (`@CurrentUser('sub')`), never from the request DTO.
 */

export type BookingStatus = 'pending' | 'confirmed' | 'cancelled';
export type PaymentStatus = 'unpaid' | 'paid' | 'refunded';

/** Client-supplied booking payload (`userId` and `totalPrice` are strictly forbidden). */
export interface CreateBookingInput {
  readonly tourScheduleId: string;
  readonly pax: number;
}

/** Minimal active schedule projection required inside the booking transaction. */
export interface ActiveTourSchedule {
  readonly id: string;
  readonly quota: number;
  /** Unit price per passenger in raw integer minor units (e.g., cents). */
  readonly dynamicPrice: number;
  readonly deletedAt: Date | null;
}

/** Persisted booking entity returned after transactional commit. */
export interface BookingRecord {
  readonly id: string;
  readonly userId: string;
  readonly tourScheduleId: string;
  readonly pax: number;
  /** Server-computed total (`pax * dynamicPrice`) in raw integer minor units. */
  readonly totalPrice: number;
  readonly status: BookingStatus;
  readonly paymentStatus: PaymentStatus;
  readonly createdAt: Date;
}

/** Transactional persistence boundary (implemented with Drizzle ORM in production). */
export interface BookingTransactionContext {
  /**
   * Loads a schedule where `id = scheduleId AND deleted_at IS NULL`.
   * Planned Phase 8 hardening appends `FOR UPDATE` row-level locking here.
   */
  findActiveSchedule(scheduleId: string): Promise<ActiveTourSchedule | null>;

  /** Atomically updates the remaining seat quota for the schedule. */
  updateScheduleQuota(scheduleId: string, nextQuota: number): Promise<void>;

  /** Inserts a newly created booking row within the active transaction. */
  insertBooking(record: {
    readonly userId: string;
    readonly tourScheduleId: string;
    readonly pax: number;
    readonly totalPrice: number;
    readonly status: BookingStatus;
    readonly paymentStatus: PaymentStatus;
  }): Promise<BookingRecord>;
}

/** Unit-of-work abstraction wrapping PostgreSQL `BEGIN ... COMMIT / ROLLBACK`. */
export interface DatabaseTransactionRunner {
  transaction<TResult>(
    work: (tx: BookingTransactionContext) => Promise<TResult>,
  ): Promise<TResult>;
}

export class InvalidPaxError extends Error {
  constructor(pax: number) {
    super(`Passenger count must be a positive integer; received ${pax}.`);
    this.name = 'InvalidPaxError';
  }
}

export class ScheduleNotFoundError extends Error {
  constructor(scheduleId: string) {
    super(`Active tour schedule "${scheduleId}" was not found.`);
    this.name = 'ScheduleNotFoundError';
  }
}

export class InsufficientQuotaError extends Error {
  constructor(requestedPax: number, availableQuota: number) {
    super(
      `Insufficient quota: requested ${requestedPax} seat(s), but only ${availableQuota} remain.`,
    );
    this.name = 'InsufficientQuotaError';
  }
}

/**
 * Executes the ACID booking flow:
 * 1. Validate positive integer passenger count (`pax`).
 * 2. Verify the target schedule exists and is not soft-deleted (`deletedAt === null`).
 * 3. Enforce `schedule.quota >= input.pax` to prevent overbooking.
 * 4. Decrement `tour_schedules.quota` by `input.pax`.
 * 5. Compute `totalPrice = input.pax * schedule.dynamicPrice` on the server (minor units).
 * 6. Insert the booking with `status: 'pending'` and `paymentStatus: 'unpaid'`.
 *
 * Any thrown error rolls back the entire database transaction automatically.
 */
export async function createBookingTransaction(
  db: DatabaseTransactionRunner,
  authenticatedUserId: string,
  input: CreateBookingInput,
): Promise<BookingRecord> {
  if (!Number.isInteger(input.pax) || input.pax < 1) {
    throw new InvalidPaxError(input.pax);
  }

  return db.transaction(async (tx) => {
    // 1. Active schedule lookup (enforces soft-delete filter: deleted_at IS NULL)
    const schedule = await tx.findActiveSchedule(input.tourScheduleId);
    if (schedule === null || schedule.deletedAt !== null) {
      throw new ScheduleNotFoundError(input.tourScheduleId);
    }

    // 2. Overbooking protection
    if (schedule.quota < input.pax) {
      throw new InsufficientQuotaError(input.pax, schedule.quota);
    }

    // 3. Decrement remaining schedule inventory
    const updatedQuota = schedule.quota - input.pax;
    await tx.updateScheduleQuota(schedule.id, updatedQuota);

    // 4. Authoritative server-side minor-unit pricing (zero floating-point math)
    const totalPrice = input.pax * schedule.dynamicPrice;

    // 5. Persist booking tied exclusively to the verified JWT subject
    return tx.insertBooking({
      userId: authenticatedUserId,
      tourScheduleId: schedule.id,
      pax: input.pax,
      totalPrice,
      status: 'pending',
      paymentStatus: 'unpaid',
    });
  });
}
