/**
 * 미결제 예약의 좌석 점유 기한 (보안 감사 checkout:createBooking:unpaid-seat-hold-no-expiry).
 * 좌석을 차감하는 같은 트랜잭션에서 paymentDueAt 을 기록해야 만료 워커가 좌석을 돌려줄 수 있다.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

// --- hoisted mocks ---
const mocks = vi.hoisted(() => {
  const tx = {
    booking: { create: vi.fn() },
    bookingEvent: { create: vi.fn() },
  };
  return { tx };
});

vi.mock("@/shared/lib/db", () => ({
  db: {
    departure: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        priceAdult: 1_000_000,
        priceChild: 700_000,
        priceInfant: 0,
        departureDate: new Date("2030-06-01T00:00:00Z"),
        penaltyPolicyKey: "peak_season",
        product: { penaltyPolicyKey: "standard_overseas" },
      }),
    },
    $transaction: vi.fn().mockImplementation(
      (callback: (tx: typeof mocks.tx) => Promise<unknown>) => callback(mocks.tx),
    ),
  },
}));

vi.mock("../seatLock", () => ({
  reserveSeats: vi.fn().mockResolvedValue(undefined),
  releaseSeats: vi.fn().mockResolvedValue(undefined),
  InsufficientCapacityError: class extends Error {},
}));

vi.mock("@/shared/lib/email-job/enqueue", () => ({
  enqueueEmailJob: vi.fn(),
}));

vi.mock("@/entities/penalty-policy", () => ({
  resolvePenaltyPolicyKey: (p: string | null, d: string | null) => d ?? p ?? "standard_overseas",
  getActivePenaltyTiers: vi.fn().mockResolvedValue({ version: 2, tiers: [] }),
}));

import { createBooking } from "../mutations";
import { PAYMENT_HOLD_MINUTES } from "../../model/paymentHold";

function makeInput() {
  return {
    departureId: "cldev00000000000001",
    userId: "cluse00000000000001",
    adultCount: 1,
    childCount: 0,
    infantCount: 0,
    expectedTotalPrice: 1_000_000,
    travelers: [
      {
        lastNameEn: "KIM",
        firstNameEn: "MINHO",
        gender: "MALE" as const,
        birthDate: new Date("1990-05-15"),
      },
    ],
    termKeys: ["term-privacy", "term-usage"],
  };
}

describe("createBooking — 결제 기한(paymentDueAt)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.tx.booking.create.mockResolvedValue({ id: "clbk00000000000001" });
    mocks.tx.bookingEvent.create.mockResolvedValue({});
  });

  it("좌석을 잡는 예약에 지금부터 30분 뒤의 결제 기한을 기록한다", async () => {
    const before = Date.now();
    await createBooking(makeInput());
    const after = Date.now();
    const data = (mocks.tx.booking.create.mock.calls[0][0] as { data: { paymentDueAt?: Date } }).data;
    expect(data.paymentDueAt).toBeInstanceOf(Date);
    const due = data.paymentDueAt!.getTime();
    expect(due).toBeGreaterThanOrEqual(before + PAYMENT_HOLD_MINUTES * 60_000);
    expect(due).toBeLessThanOrEqual(after + PAYMENT_HOLD_MINUTES * 60_000);
  });

  it("점유 시간은 30분이다", () => {
    expect(PAYMENT_HOLD_MINUTES).toBe(30);
  });
});
