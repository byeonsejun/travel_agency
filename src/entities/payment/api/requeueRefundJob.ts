import { db } from "@/shared/lib/db";
import { reserveRefund } from "./ledger";

export type RequeueResult = "requeued" | "not_failed" | "exceeds_refundable";

class RollbackExceeds extends Error {}

/**
 * 영구 실패(FAILED)한 RefundJob 을 관리자가 다시 시도할 때 쓴다.
 *
 * 영구 실패 경로(refundRetry)는 원장 예약(Payment.refundedAmount)을 풀어 둔다. 예전 재시도는
 * FAILED→PENDING 만 바꿔서, 크론이 다시 환불하면 토스로는 돈이 나가는데 refundedAmount 는 그만큼
 * 빠진 채로 남았다. 그러면 이후 환불 한도가 실제보다 크게 계산된다.
 *
 * 한 트랜잭션에서 (1) FAILED 일 때만 PENDING 으로 바꾸고(compare-and-set, 동시 클릭 1회만 성공),
 * (2) 원장 예약을 다시 잡는다. 남은 환불 가능액이 모자라면 전체 롤백해 FAILED 로 남긴다.
 * 여행자 연결(canceledByRefundJobId)은 영구 실패 때도 유지되므로, 정산 때 크론이 그대로 찾는다.
 */
export async function requeueFailedRefundJob(jobId: string): Promise<RequeueResult> {
  try {
    return await db.$transaction(async (tx) => {
      const job = await tx.refundJob.findUnique({
        where: { id: jobId },
        select: { id: true, status: true, amount: true, paymentId: true, payment: { select: { amount: true } } },
      });
      if (!job || job.status !== "FAILED") return "not_failed" as const;

      const claimed = await tx.refundJob.updateMany({
        where: { id: jobId, status: "FAILED" },
        data: { status: "PENDING", nextRunAt: new Date() },
      });
      if (claimed.count === 0) return "not_failed" as const;

      if (job.amount > 0) {
        const reserved = await reserveRefund(tx, {
          paymentId: job.paymentId,
          amount: job.payment.amount,
          requestedRefund: job.amount,
        });
        if (!reserved) throw new RollbackExceeds();
      }
      return "requeued" as const;
    });
  } catch (err) {
    if (err instanceof RollbackExceeds) return "exceeds_refundable";
    throw err;
  }
}
