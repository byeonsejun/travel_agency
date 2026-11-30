import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  transitionStatusTx: vi.fn(),
  tx: { booking: { findFirst: vi.fn() } },
  db: { $transaction: vi.fn(), booking: { findMany: vi.fn() } },
}));
vi.mock("@/shared/lib/db", () => ({ db: mocks.db }));
vi.mock("../mutations", () => ({ transitionStatusTx: mocks.transitionStatusTx }));

import { listOverdueUnpaidBookings, expireUnpaidBooking, overdueUnpaidWhere } from "../expireUnpaid";
import { InvalidTransitionError } from "../../model/transitions";

const NOW = new Date("2026-11-29T10:00:00Z");

beforeEach(() => {
  vi.clearAllMocks();
  mocks.db.$transaction.mockImplementation(async (cb: (t: unknown) => unknown) => cb(mocks.tx));
});

describe("overdueUnpaidWhere", () => {
  it("좌석을 잡은 미결제 상태 + 기한 지남 + 결제 진행 중 아님", () => {
    expect(overdueUnpaidWhere(NOW)).toEqual({
      status: { in: ["RECEIVED", "AWAITING_GROUP", "DEPARTURE_CONFIRMED"] },
      OR: [
        { paymentDueAt: { lt: NOW } },
        // 결제 기한이 생기기 전에 만든 예약: 생성 후 30분이 지났으면 같은 기준으로 만료
        { paymentDueAt: null, createdAt: { lt: new Date(NOW.getTime() - 30 * 60_000) } },
      ],
      payments: { none: { status: { in: ["PENDING", "PAID"] } } },
    });
  });
});

describe("listOverdueUnpaidBookings", () => {
  it("오래된 예약 순으로 limit 만큼 id·productId 를 돌려준다", async () => {
    mocks.db.booking.findMany.mockResolvedValue([{ id: "b1", departure: { productId: "p1" } }]);
    const res = await listOverdueUnpaidBookings({ limit: 20, now: NOW });
    expect(res).toEqual([{ id: "b1", productId: "p1" }]);
    expect(mocks.db.booking.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: overdueUnpaidWhere(NOW), orderBy: { createdAt: "asc" }, take: 20 }),
    );
  });
});

describe("expireUnpaidBooking", () => {
  it("트랜잭션 안에서 조건을 다시 확인한 뒤 CANCELED_BY_AGENCY 로 전이한다(좌석 반환은 전이가 처리)", async () => {
    mocks.tx.booking.findFirst.mockResolvedValue({ id: "b1" });
    mocks.transitionStatusTx.mockResolvedValue({});
    const res = await expireUnpaidBooking("b1", NOW);
    expect(res).toBe("expired");
    expect(mocks.tx.booking.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "b1", ...overdueUnpaidWhere(NOW) } }),
    );
    expect(mocks.transitionStatusTx).toHaveBeenCalledWith(
      mocks.tx,
      expect.objectContaining({ bookingId: "b1", to: "CANCELED_BY_AGENCY", actor: "system:payment-expiry" }),
    );
  });

  it("그 사이 결제됐거나 취소됐으면 아무것도 하지 않는다", async () => {
    mocks.tx.booking.findFirst.mockResolvedValue(null);
    expect(await expireUnpaidBooking("b1", NOW)).toBe("skipped");
    expect(mocks.transitionStatusTx).not.toHaveBeenCalled();
  });

  it("동시에 돈 다른 워커가 먼저 취소했으면(InvalidTransitionError) skipped", async () => {
    mocks.tx.booking.findFirst.mockResolvedValue({ id: "b1" });
    mocks.transitionStatusTx.mockRejectedValue(new InvalidTransitionError("CANCELED_BY_AGENCY", "CANCELED_BY_AGENCY"));
    expect(await expireUnpaidBooking("b1", NOW)).toBe("skipped");
  });
});
