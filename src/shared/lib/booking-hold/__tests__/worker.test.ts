import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  listOverdueUnpaidBookings: vi.fn(),
  expireUnpaidBooking: vi.fn(),
  revalidateTag: vi.fn(),
}));
vi.mock("@/entities/booking", () => ({
  listOverdueUnpaidBookings: mocks.listOverdueUnpaidBookings,
  expireUnpaidBooking: mocks.expireUnpaidBooking,
}));
vi.mock("@/entities/departure", () => ({
  tagDeparturesByProduct: (pid: string) => `product:${pid}:departures`,
}));
vi.mock("next/cache", () => ({ revalidateTag: mocks.revalidateTag }));
vi.mock("@/shared/lib/observability", () => ({
  logger: { info: vi.fn(), error: vi.fn() },
  metrics: { incr: vi.fn() },
}));

import { processExpiredBookingHolds } from "../worker";

beforeEach(() => vi.clearAllMocks());

describe("processExpiredBookingHolds", () => {
  it("만료 예약을 하나씩 취소하고, 좌석이 돌아온 상품의 출발편 캐시를 무효화한다", async () => {
    mocks.listOverdueUnpaidBookings.mockResolvedValue([
      { id: "b1", productId: "p1" },
      { id: "b2", productId: "p1" },
      { id: "b3", productId: "p2" },
    ]);
    mocks.expireUnpaidBooking
      .mockResolvedValueOnce("expired")
      .mockResolvedValueOnce("skipped")
      .mockResolvedValueOnce("expired");

    const res = await processExpiredBookingHolds({ limit: 20 });

    expect(res).toEqual({ processed: 3, summary: { expired: 2, skipped: 1 } });
    expect(mocks.revalidateTag.mock.calls).toEqual([
      ["product:p1:departures", "max"],
      ["product:p2:departures", "max"],
    ]);
  });

  it("한 건이 예외를 던져도 나머지는 계속 처리한다", async () => {
    mocks.listOverdueUnpaidBookings.mockResolvedValue([
      { id: "b1", productId: "p1" },
      { id: "b2", productId: "p2" },
    ]);
    mocks.expireUnpaidBooking.mockRejectedValueOnce(new Error("db down")).mockResolvedValueOnce("expired");

    const res = await processExpiredBookingHolds({ limit: 20 });

    expect(res).toEqual({ processed: 2, summary: { error: 1, expired: 1 } });
    expect(mocks.revalidateTag.mock.calls).toEqual([["product:p2:departures", "max"]]);
  });
});
