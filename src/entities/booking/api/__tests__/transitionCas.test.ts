import { describe, it, expect, vi, beforeEach } from "vitest";
import { Prisma } from "@prisma/client";

const releaseSeats = vi.fn();
vi.mock("../seatLock", () => ({
  reserveSeats: vi.fn(),
  releaseSeats: (...args: unknown[]) => releaseSeats(...args),
  InsufficientCapacityError: class extends Error {},
}));
vi.mock("@/shared/lib/email-job/enqueue", () => ({ enqueueEmailJob: vi.fn() }));
vi.mock("@/shared/lib/analytics-job/enqueue", () => ({ enqueueAnalyticsJob: vi.fn() }));

import { transitionStatusTx } from "../mutations";
import { InvalidTransitionError } from "../../model/transitions";

const current = { id: "bk1", status: "DEPARTURE_CONFIRMED", departureId: "d1", adultCount: 2, childCount: 0 };

function makeTx(update: ReturnType<typeof vi.fn>) {
  return {
    booking: { findUniqueOrThrow: vi.fn().mockResolvedValue(current), update },
    bookingEvent: { create: vi.fn() },
  } as never;
}

describe("transitionStatusTx — 상태 compare-and-set", () => {
  beforeEach(() => releaseSeats.mockClear());

  it("읽은 상태 그대로일 때만 바꾼다(where 에 현재 status 포함)", async () => {
    const update = vi.fn().mockResolvedValue({ ...current, status: "CANCELED_BY_USER" });
    await transitionStatusTx(makeTx(update), { bookingId: "bk1", to: "CANCELED_BY_USER", actor: "user:u1" });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "bk1", status: "DEPARTURE_CONFIRMED" } }),
    );
    expect(releaseSeats).toHaveBeenCalledOnce();
  });

  it("그 사이 다른 요청이 먼저 바꿨으면(P2025) 좌석을 돌려주지 않고 InvalidTransitionError", async () => {
    // 같은 미결제 예약을 동시에 두 번 취소하면 둘 다 DEPARTURE_CONFIRMED 를 읽고 좌석을 두 번
    // 돌려줬다(보안 감사 booking:transitionStatusTx:double-seat-release-race). 상태 변경에 성공한
    // 쪽만 좌석을 돌려줘야 한다.
    const lost = new Prisma.PrismaClientKnownRequestError("Record to update not found.", {
      code: "P2025",
      clientVersion: "5.22.0",
    });
    const update = vi.fn().mockRejectedValue(lost);
    await expect(
      transitionStatusTx(makeTx(update), { bookingId: "bk1", to: "CANCELED_BY_USER", actor: "user:u1" }),
    ).rejects.toBeInstanceOf(InvalidTransitionError);
    expect(releaseSeats).not.toHaveBeenCalled();
  });
});
