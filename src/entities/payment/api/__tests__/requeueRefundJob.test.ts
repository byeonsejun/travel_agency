import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  tx: {
    refundJob: { findUnique: vi.fn(), updateMany: vi.fn() },
  },
  db: { $transaction: vi.fn() },
  reserveRefund: vi.fn(),
}));
vi.mock("@/shared/lib/db", () => ({ db: mocks.db }));
vi.mock("../ledger", () => ({ reserveRefund: mocks.reserveRefund }));

import { requeueFailedRefundJob } from "../requeueRefundJob";

// 영구 실패 때 원장 예약(refundedAmount)을 풀어 두는데, 예전 관리자 재시도는 FAILED→PENDING 만 바꿔서
// 크론이 다시 환불하면 토스로는 돈이 나가도 refundedAmount 는 그만큼 빠진 채로 남았다.
const job = { id: "j1", status: "FAILED", amount: 30_000, paymentId: "p1", payment: { amount: 90_000 } };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.db.$transaction.mockImplementation(async (cb: (t: unknown) => unknown) => cb(mocks.tx));
  mocks.tx.refundJob.findUnique.mockResolvedValue(job);
  mocks.tx.refundJob.updateMany.mockResolvedValue({ count: 1 });
  mocks.reserveRefund.mockResolvedValue(true);
});

describe("requeueFailedRefundJob", () => {
  it("FAILED 를 PENDING 으로 돌리고 같은 트랜잭션에서 원장 예약을 다시 잡는다", async () => {
    expect(await requeueFailedRefundJob("j1")).toBe("requeued");
    expect(mocks.tx.refundJob.updateMany).toHaveBeenCalledWith({
      where: { id: "j1", status: "FAILED" },
      data: expect.objectContaining({ status: "PENDING", nextRunAt: expect.any(Date) }),
    });
    expect(mocks.reserveRefund).toHaveBeenCalledWith(mocks.tx, {
      paymentId: "p1",
      amount: 90_000,
      requestedRefund: 30_000,
    });
  });

  it("FAILED 가 아니면(이미 누가 재시도함) 아무것도 바꾸지 않는다", async () => {
    mocks.tx.refundJob.findUnique.mockResolvedValue({ ...job, status: "PENDING" });
    expect(await requeueFailedRefundJob("j1")).toBe("not_failed");
    expect(mocks.tx.refundJob.updateMany).not.toHaveBeenCalled();
  });

  it("동시에 눌러 CAS 에서 지면 not_failed", async () => {
    mocks.tx.refundJob.updateMany.mockResolvedValue({ count: 0 });
    expect(await requeueFailedRefundJob("j1")).toBe("not_failed");
    expect(mocks.reserveRefund).not.toHaveBeenCalled();
  });

  it("남은 환불 가능액이 모자라면 롤백하고 FAILED 로 남긴다", async () => {
    mocks.reserveRefund.mockResolvedValue(false);
    expect(await requeueFailedRefundJob("j1")).toBe("exceeds_refundable");
  });

  it("0원 job(100% 위약금)은 원장을 건드리지 않고 다시 대기시킨다", async () => {
    mocks.tx.refundJob.findUnique.mockResolvedValue({ ...job, amount: 0 });
    expect(await requeueFailedRefundJob("j1")).toBe("requeued");
    expect(mocks.reserveRefund).not.toHaveBeenCalled();
  });
});
