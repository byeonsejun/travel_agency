import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({ listFinishedTrips: vi.fn(), completeFinishedTrip: vi.fn() }));
vi.mock("@/entities/booking", () => ({
  listFinishedTrips: mocks.listFinishedTrips,
  completeFinishedTrip: mocks.completeFinishedTrip,
}));
vi.mock("@/shared/lib/observability", () => ({ logger: { error: vi.fn() }, metrics: { incr: vi.fn() } }));

import { processFinishedTrips } from "../worker";

beforeEach(() => vi.clearAllMocks());

describe("processFinishedTrips", () => {
  it("끝난 여행을 하나씩 완료 처리하고, 한 건의 예외가 나머지를 막지 않는다", async () => {
    mocks.listFinishedTrips.mockResolvedValue(["b1", "b2", "b3"]);
    mocks.completeFinishedTrip
      .mockResolvedValueOnce("completed")
      .mockRejectedValueOnce(new Error("db"))
      .mockResolvedValueOnce("skipped");
    expect(await processFinishedTrips({ limit: 20 })).toEqual({
      processed: 3,
      summary: { completed: 1, error: 1, skipped: 1 },
    });
  });
});
