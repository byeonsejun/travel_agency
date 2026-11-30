import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  transitionStatusTx: vi.fn(),
  tx: { booking: { findFirst: vi.fn() } },
  db: { $transaction: vi.fn(), booking: { findMany: vi.fn() } },
}));
vi.mock("@/shared/lib/db", () => ({ db: mocks.db }));
vi.mock("../mutations", () => ({ transitionStatusTx: mocks.transitionStatusTx }));

import { finishedTripWhere, listFinishedTrips, completeFinishedTrip } from "../completeTrips";
import { InvalidTransitionError } from "../../model/transitions";

// 2026-11-30 10:00 KST
const NOW = new Date("2026-11-30T01:00:00Z");

beforeEach(() => {
  vi.clearAllMocks();
  mocks.db.$transaction.mockImplementation(async (cb: (t: unknown) => unknown) => cb(mocks.tx));
});

describe("finishedTripWhere", () => {
  it("결제된 예약 중 귀국일이 오늘(KST)보다 이전이고 진행 중 환불이 없는 것", () => {
    expect(finishedTripWhere(NOW)).toEqual({
      status: { in: ["PAID", "READY"] },
      departure: { returnDate: { lt: new Date("2026-11-30T00:00:00Z") } },
      refundJobs: { none: { status: { in: ["PENDING", "IN_PROGRESS"] } } },
    });
  });
});

describe("listFinishedTrips", () => {
  it("귀국일이 오래된 순으로 limit 만큼 id 를 돌려준다", async () => {
    mocks.db.booking.findMany.mockResolvedValue([{ id: "b1" }]);
    expect(await listFinishedTrips({ limit: 20, now: NOW })).toEqual(["b1"]);
    expect(mocks.db.booking.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: finishedTripWhere(NOW), take: 20, orderBy: { departure: { returnDate: "asc" } } }),
    );
  });
});

describe("completeFinishedTrip", () => {
  it("트랜잭션 안에서 조건을 다시 확인하고 COMPLETED 로 전이한다", async () => {
    mocks.tx.booking.findFirst.mockResolvedValue({ id: "b1" });
    expect(await completeFinishedTrip("b1", NOW)).toBe("completed");
    expect(mocks.tx.booking.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "b1", ...finishedTripWhere(NOW) } }),
    );
    expect(mocks.transitionStatusTx).toHaveBeenCalledWith(
      mocks.tx,
      expect.objectContaining({ bookingId: "b1", to: "COMPLETED", actor: "system:trip-complete" }),
    );
  });
  it("그 사이 취소·환불이 시작됐으면 건너뛴다", async () => {
    mocks.tx.booking.findFirst.mockResolvedValue(null);
    expect(await completeFinishedTrip("b1", NOW)).toBe("skipped");
    expect(mocks.transitionStatusTx).not.toHaveBeenCalled();
  });
  it("다른 실행이 먼저 바꿨으면(InvalidTransitionError) 건너뛴다", async () => {
    mocks.tx.booking.findFirst.mockResolvedValue({ id: "b1" });
    mocks.transitionStatusTx.mockRejectedValue(new InvalidTransitionError("COMPLETED", "COMPLETED"));
    expect(await completeFinishedTrip("b1", NOW)).toBe("skipped");
  });
});
