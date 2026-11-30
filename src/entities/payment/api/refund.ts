/**
 * 환불 + RefundJob 보상 트랜잭션 (spec §5.4, domain-booking R7)
 *
 * Phase 1 (DB Tx) : RefundJob 중복 검사 + IN_PROGRESS enqueue (reserve)
 * Phase 2 (외부 IO): tossClient.cancel — DB tx 밖 (R3 절대 규칙)
 * Phase 3 (DB Tx) : Payment CANCELED/PARTIAL_CANCELED + RefundJob SUCCEEDED + PaymentEvent REFUND_REQUEST
 *
 * Phase 2 실패 시 → RefundJob PENDING + backoff(attempts) 재적재 → REFUND_DEFERRED throw
 * (cron worker가 비동기 재시도 — self-healing)
 *
 * booking 전이(좌석 환원)는 onSettled 콜백 또는 transitionStatusTx에서 처리.
 */

import type { PaxType, Prisma, RefundKind } from "@prisma/client";
import { db } from "@/shared/lib/db";
import { tossClient } from "@/shared/lib/toss";
import {
  transitionStatusTx,
  releaseSeats as releaseSeatsRaw,
} from "@/entities/booking";
import { metrics, captureException } from "@/shared/lib/observability";
import { PaymentError } from "./errors";
import { computePenalty, getTiersBySnapshot } from "@/entities/penalty-policy";
import { reserveRefund } from "./ledger";
import { isPastDateKst } from "@/shared/lib/kstDate";
import { REFUNDABLE_PAYMENT_STATUSES, refundableAmount } from "../model/refundable";
import {
  discretionaryKey,
  travelerCancelKey,
  fullCancelKey,
} from "../model/refundKeys";
import { enqueueEmailJob } from "@/shared/lib/email-job/enqueue";
import { enqueueAnalyticsJob } from "@/shared/lib/analytics-job/enqueue";

interface SagaCore {
  bookingId: string;
  paymentId: string;
  tossPaymentKey: string;
  amount: number;              // payment 총액
  prevRefundedAmount: number;  // reserve 전 refundedAmount (status 결정용)
  refundAmount: number;        // 이번 환불 실액
  penaltyAmount: number;
  baseAmount: number;
  seatsReleased: number;
  kind: RefundKind;
  idempotencyKey: string;
  actor: string;
  reason?: string;
  /** 이 환불로 취소되는 여행자. Phase 1 에서 RefundJob 에 연결한다(DISCRETIONARY 는 없음). */
  travelerIds?: string[];
}

/**
 * 공통 3-phase 환불 사가.
 * Phase1 멱등+예약(reserve) → Phase2 PG(Tx 밖) → Phase3 정산(settle).
 * onSettled: 정산 후 booking 전이·좌석·traveler 표식 등 부가 처리를 호출자가 주입.
 */
async function runRefundSaga(
  core: SagaCore,
  onSettled?: () => Promise<void>
): Promise<void> {
  // Phase 1: 멱등 검사 + reserve (DB Tx)
  const created = await db.$transaction(async (tx) => {
    const existing = await tx.refundJob.findUnique({
      where: { idempotencyKey: core.idempotencyKey },
      select: { id: true },
    });
    if (existing) return null; // 멱등 no-op

    const ok = await reserveRefund(tx, {
      paymentId: core.paymentId,
      amount: core.amount,
      requestedRefund: core.refundAmount,
    });
    if (!ok) throw new PaymentError("REFUND_EXCEEDS_REFUNDABLE", { requestedRefund: core.refundAmount });

    const job = await tx.refundJob.create({
      data: {
        bookingId: core.bookingId,
        paymentId: core.paymentId,
        amount: core.refundAmount,
        penaltyAmount: core.penaltyAmount,
        baseAmount: core.baseAmount,
        seatsReleased: core.seatsReleased,
        kind: core.kind,
        idempotencyKey: core.idempotencyKey,
        reason: core.reason ?? null,
        actor: core.actor,
        status: "IN_PROGRESS",
      },
      select: { id: true, attempts: true },
    });

    // 대상 여행자를 이 job 에 먼저 연결한다(canceledAt 은 정산 때). 예전엔 정산 콜백(onSettled)에서만
    // 연결해서, 토스 실패로 보류된 job 을 크론이 정산하면 여행자를 못 찾아 좌석이 새고 같은 여행자가
    // 다시 환불 대상이 됐다. 동시에 다른 요청이 먼저 연결했으면 개수가 모자라므로 전체 롤백한다.
    if (core.travelerIds && core.travelerIds.length > 0) {
      const linked = await tx.traveler.updateMany({
        where: {
          id: { in: core.travelerIds },
          bookingId: core.bookingId,
          canceledAt: null,
          canceledByRefundJobId: null,
        },
        data: { canceledByRefundJobId: job.id },
      });
      if (linked.count !== core.travelerIds.length) {
        throw new PaymentError("NO_ACTIVE_TRAVELERS");
      }
    }
    return job;
  });
  if (!created) return; // 멱등 종료

  // Phase 2: 외부 PG 취소 (Tx 밖 — ADR-0003)
  // 100% 위약금 등으로 실환불액이 0이면 Toss cancel(cancelAmount:0)은 거부되므로 skip.
  // 머니무브만 없고 settle(Phase 3)·booking 전이(onSettled)는 정상 수행한다.
  if (core.refundAmount > 0) {
    try {
      await tossClient.cancel({
        paymentKey: core.tossPaymentKey,
        cancelReason: core.reason ?? "환불 요청",
        cancelAmount: core.refundAmount,
        idempotencyKey: created.id,
      });
    } catch (err) {
      await db.refundJob.update({
        where: { id: created.id },
        data: {
          status: "PENDING",
          attempts: { increment: 1 },
          nextRunAt: backoff(created.attempts),
          lastError: String(err),
        },
      });
      metrics.incr("payment.refund.deferred");
      captureException(err, { bookingId: core.bookingId });
      throw new PaymentError("REFUND_DEFERRED", { cause: String(err) });
    }
  } else {
    metrics.incr("payment.refund.zero_amount_skip");
  }

  // Phase 3: 정산 (DB Tx)
  const newRefundedAmount = core.prevRefundedAmount + core.refundAmount;
  // FULL_CANCEL은 booking이 terminal(CANCELED_BY_*)로 가므로, 환불액과 무관하게 결제도
  // CANCELED로 마감한다 — 100% 위약금(0원 환불)·부분위약금 전체취소 모두 포함. [ADR-0031 갱신]
  // 진짜 부분환불(DISCRETIONARY/TRAVELER_CANCEL)만 refundedAmount<amount에서 PARTIAL_CANCELED 유지.
  await db.$transaction(async (tx) => {
    await tx.payment.update({
      where: { id: core.paymentId },
      data: {
        status:
          core.kind === "FULL_CANCEL" || newRefundedAmount >= core.amount
            ? "CANCELED"
            : "PARTIAL_CANCELED",
        canceledAt: new Date(),
      },
    });
    await tx.refundJob.update({ where: { id: created.id }, data: { status: "SUCCEEDED" } });
    await tx.paymentEvent.create({
      data: {
        providerEventId: `refund:${created.id}`,
        bookingId: core.bookingId,
        paymentId: core.paymentId,
        type: "REFUND_REQUEST",
        payload: {
          kind: core.kind,
          baseAmount: core.baseAmount,
          penaltyAmount: core.penaltyAmount,
          refundAmount: core.refundAmount,
          actor: core.actor,
        } as unknown as Prisma.InputJsonValue,
        result: "PROCESSED",
      },
    });
    // 부분 환불(DISCRETIONARY/TRAVELER_CANCEL) 완료 메일 — 트랜잭셔널 아웃박스 적재.
    // FULL_CANCEL 은 onSettled 의 booking 전이가 REFUND_COMPLETED 를 적재하므로 제외(중복 방지).
    if (core.kind !== "FULL_CANCEL") {
      await enqueueEmailJob(tx, {
        type: "PARTIAL_REFUND_COMPLETED",
        dedupeKey: `partial-refund-completed:${created.id}`,
        bookingId: core.bookingId,
        refundJobId: created.id,
      });
    }
    // GA4 refund 아웃박스 (ADR-0062) — 메일과 달리 FULL_CANCEL 포함 모든 kind 를 보고해야
    // GA4 매출이 상쇄된다. 실환불액 0(100% 위약금, Toss-skip)은 머니무브가 없으므로 제외.
    if (core.refundAmount > 0) {
      await enqueueAnalyticsJob(tx, {
        type: "REFUND",
        dedupeKey: `ga-refund:${created.id}`,
        bookingId: core.bookingId,
        refundJobId: created.id,
        occurredAt: new Date(),
      });
    }
  });
  metrics.incr("payment.refund.success");

  if (onSettled) await onSettled();
}

interface DiscretionaryInput {
  bookingId: string;
  paymentId: string;
  amount: number;        // 환불 요청액
  actor: string;
  requestId: string;     // UI 생성 멱등 토큰
  reason?: string;
}

/** 관리자 재량 환불 — 좌석/booking/traveler 불변, 순수 금액 환불. */
export async function refundDiscretionary(input: DiscretionaryInput): Promise<void> {
  const payment = await db.payment.findFirst({
    where: { id: input.paymentId, status: { in: ["PAID", "PARTIAL_CANCELED"] } },
    select: { id: true, amount: true, refundedAmount: true, tossPaymentKey: true },
  });
  if (!payment?.tossPaymentKey) throw new PaymentError("PAID_PAYMENT_NOT_FOUND");

  await runRefundSaga({
    bookingId: input.bookingId,
    paymentId: payment.id,
    tossPaymentKey: payment.tossPaymentKey,
    amount: payment.amount,
    prevRefundedAmount: payment.refundedAmount,
    refundAmount: input.amount,
    penaltyAmount: 0,
    baseAmount: 0,
    seatsReleased: 0,
    kind: "DISCRETIONARY",
    idempotencyKey: discretionaryKey(input.bookingId, input.requestId),
    actor: input.actor,
    reason: input.reason,
  });
  // onSettled 없음 — 좌석/booking 전이 불필요
}

// ── 지수 백오프: 30s / 5m / 30m / 2h / 6h ────────────────────────
const BACKOFF_DELAYS_MS = [
  30_000,                // attempt 0 실패 → 30초 후 재시도
  5 * 60_000,            // attempt 1 실패 → 5분
  30 * 60_000,           // attempt 2 실패 → 30분
  2 * 60 * 60_000,       // attempt 3 실패 → 2시간
  6 * 60 * 60_000,       // attempt 4+ 실패 → 6시간 (최대)
];

export function backoff(attempts: number): Date {
  const delayMs = BACKOFF_DELAYS_MS[Math.min(attempts, BACKOFF_DELAYS_MS.length - 1)];
  return new Date(Date.now() + delayMs);
}

/**
 * 취소 여행자 목록으로 환불 base + 좌석 환원 수를 계산하는 순수 함수.
 * ADULT/CHILD만 좌석 점유(INFANT 미차감).
 */
export function computeCanceledBase(
  travelers: { paxType: PaxType | null; unitPrice: number }[]
): { canceledBase: number; seatsReleased: number } {
  let canceledBase = 0;
  let seatsReleased = 0;
  for (const t of travelers) {
    canceledBase += t.unitPrice;
    if (t.paxType === "ADULT" || t.paxType === "CHILD") seatsReleased += 1;
  }
  return { canceledBase, seatsReleased };
}

interface TravelerCancelInput {
  bookingId: string;
  travelerIds: string[];
  actor: string;
  applyPenalty: boolean;
  reason?: string;
}

/** 여행자 부분 취소 — 취소분 base에 위약금 적용, 좌석 N개 환원, 마지막이면 booking terminal. */
export async function refundTraveler(input: TravelerCancelInput): Promise<void> {
  const booking = await db.booking.findUnique({
    where: { id: input.bookingId },
    select: {
      id: true,
      status: true,
      departureId: true,
      penaltyPolicyKey: true,
      penaltyPolicyVersion: true,
      departure: { select: { departureDate: true } },
      travelers: {
        select: { id: true, paxType: true, unitPrice: true, canceledAt: true, canceledByRefundJobId: true },
      },
    },
  });
  if (!booking) throw new PaymentError("BOOKING_NOT_FOUND");
  if (!["PAID", "READY"].includes(booking.status)) {
    throw new PaymentError("BOOKING_NOT_REFUNDABLE", { current: booking.status });
  }
  // 고객 셀프 취소는 출발일까지만. 출발일이 지나면(다음 날부터) PG 호출 전에 거절한다.
  // 예전엔 예약 상태만 봐서, 다녀온 여행을 셀프 취소해 위약금 마지막 구간(50%)만큼 환불받았다.
  // 출발 당일은 위약금 정책대로 두고, 관리자(admin:)·시스템 취소는 그대로 허용한다.
  if (input.actor.startsWith("user:") && isPastDateKst(booking.departure.departureDate)) {
    throw new PaymentError("TRIP_ALREADY_DEPARTED");
  }

  // 보류 중인 여행자 환불(job 에 연결됐지만 아직 정산 전)이 있으면 새 환불을 받지 않는다.
  // 그 job 이 크론에서 정산되기 전에 같은 여행자를 다시 고르면 이중 환불이 됐다.
  if (booking.travelers.some((t) => t.canceledAt === null && t.canceledByRefundJobId != null)) {
    throw new PaymentError("REFUND_ALREADY_REQUESTED");
  }

  const targetTravelers = booking.travelers.filter(
    (t) => input.travelerIds.includes(t.id) && t.canceledAt === null
  );
  if (targetTravelers.length === 0) throw new PaymentError("NO_ACTIVE_TRAVELERS");

  const { canceledBase, seatsReleased } = computeCanceledBase(targetTravelers);
  // 예약 스냅샷(key, version)으로 위약금 tiers 복원 — $transaction 밖 read (사가 진입 전).
  const tiers = await getTiersBySnapshot(booking.penaltyPolicyKey, booking.penaltyPolicyVersion);
  const { penaltyAmount, refundAmount: policyRefundAmount } = input.applyPenalty
    ? computePenalty({ baseAmount: canceledBase, departureDate: booking.departure.departureDate, now: new Date(), tiers })
    : { penaltyAmount: 0, refundAmount: canceledBase };

  const payment = await db.payment.findFirst({
    where: { bookingId: input.bookingId, status: { in: [...REFUNDABLE_PAYMENT_STATUSES] } },
    select: { id: true, amount: true, refundedAmount: true, tossPaymentKey: true },
  });
  if (!payment?.tossPaymentKey) throw new PaymentError("PAID_PAYMENT_NOT_FOUND");

  // 실제 환불액은 남은 환불 가능액을 넘을 수 없다. 재량 환불(DISCRETIONARY)은 여행자 base 와
  // 무관하게 돈만 먼저 돌려준 것이라(ADR-0036), 그 뒤 전체 취소의 base−위약금이 잔액보다 클 수
  // 있다. 상한이 없으면 reserveRefund 가 거부해 취소 자체가 막힌다.
  const refundAmount = Math.min(policyRefundAmount, refundableAmount(payment));

  // 취소 후 남은 활성 여행자 수 → 0이면 booking terminal
  const remainingActive = booking.travelers.filter(
    (t) => t.canceledAt === null && !input.travelerIds.includes(t.id)
  ).length;
  const isLast = remainingActive === 0;

  const idempotencyKey = isLast
    ? fullCancelKey(booking.id)
    : travelerCancelKey(booking.id, input.travelerIds);

  await runRefundSaga(
    {
      bookingId: booking.id,
      paymentId: payment.id,
      tossPaymentKey: payment.tossPaymentKey,
      amount: payment.amount,
      prevRefundedAmount: payment.refundedAmount,
      refundAmount,
      penaltyAmount,
      baseAmount: canceledBase,
      seatsReleased,
      kind: isLast ? "FULL_CANCEL" : "TRAVELER_CANCEL",
      idempotencyKey,
      actor: input.actor,
      reason: input.reason,
      travelerIds: targetTravelers.map((t) => t.id),
    },
    async () => {
      // settle 후처리: traveler 표식 + 좌석 정밀 환원 + (마지막이면) terminal 전이
      await db.$transaction(async (tx) => {
        // traveler 표식 — 취소 RefundJob ID 연결
        const rj = await tx.refundJob.findFirstOrThrow({
          where: { idempotencyKey },
          select: { id: true },
        });
        await tx.traveler.updateMany({
          where: { id: { in: input.travelerIds }, canceledAt: null },
          data: { canceledAt: new Date(), canceledByRefundJobId: rj.id },
        });
        // 좌석 정밀 환원 (사가가 이미 seatsReleased를 RefundJob에 기록)
        if (seatsReleased > 0) {
          await releaseSeatsRaw(tx, booking.departureId, seatsReleased);
        }
        // 마지막 여행자면 booking terminal 전이 (skipSeatReturn — 좌석 이중환원 방지)
        if (isLast) {
          await transitionStatusTx(tx, {
            bookingId: booking.id,
            to: input.actor.startsWith("user:") ? "CANCELED_BY_USER" : "CANCELED_BY_AGENCY",
            actor: input.actor,
            reason: input.reason ?? "전체 여행자 취소 완료",
            skipSeatReturn: true,
          });
        }
      });
    }
  );
}

/** 하위호환: 예약 전체 취소 — 모든 활성 여행자를 refundTraveler에 위임. */
export async function refundBooking({
  bookingId,
  actor,
  reason,
  applyPenalty,
}: {
  bookingId: string;
  actor: string;
  reason?: string;
  applyPenalty: boolean;
}): Promise<void> {
  const booking = await db.booking.findUnique({
    where: { id: bookingId },
    select: { travelers: { where: { canceledAt: null }, select: { id: true } } },
  });
  if (!booking) throw new PaymentError("BOOKING_NOT_FOUND");
  await refundTraveler({
    bookingId,
    travelerIds: booking.travelers.map((t) => t.id),
    actor,
    applyPenalty,
    reason,
  });
}
