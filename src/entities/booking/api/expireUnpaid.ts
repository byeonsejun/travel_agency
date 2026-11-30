import type { Prisma } from "@prisma/client";
import { db } from "@/shared/lib/db";
import { transitionStatusTx } from "./mutations";
import { InvalidTransitionError } from "../model/transitions";
import { PAYMENT_HOLD_MINUTES } from "../model/paymentHold";

/**
 * 결제 기한(paymentDueAt)이 지난 미결제 예약 판정. 목록 조회와 트랜잭션 안 재확인이 같은
 * 조건을 쓰도록 한 곳에 둔다.
 * - 좌석을 잡는 미결제 상태만(RECEIVED·AWAITING_GROUP·DEPARTURE_CONFIRMED).
 * - 결제 승인이 진행 중(PENDING)이거나 막 끝난(PAID) 결제가 있으면 건너뛴다. 승인 도중 취소하면
 *   보상 취소로 이어지므로, 그 판단은 승인 흐름에 맡긴다.
 */
export function overdueUnpaidWhere(now: Date): Prisma.BookingWhereInput {
  return {
    status: { in: ["RECEIVED", "AWAITING_GROUP", "DEPARTURE_CONFIRMED"] },
    OR: [
      { paymentDueAt: { lt: now } },
      // 결제 기한(paymentDueAt)을 기록하기 전에 만든 예약은 기한이 비어 있다. 운영 DB 를 따로
      // 고치지 않고, 생성 후 점유 시간(30분)이 지났으면 같은 기준으로 만료시킨다.
      { paymentDueAt: null, createdAt: { lt: new Date(now.getTime() - PAYMENT_HOLD_MINUTES * 60_000) } },
    ],
    payments: { none: { status: { in: ["PENDING", "PAID"] } } },
  };
}

export async function listOverdueUnpaidBookings({
  limit,
  now = new Date(),
}: {
  limit: number;
  now?: Date;
}): Promise<{ id: string; productId: string }[]> {
  const rows = await db.booking.findMany({
    where: overdueUnpaidWhere(now),
    // 기한이 빈 예전 예약도 섞이므로 생성 순으로 오래된 것부터.
    orderBy: { createdAt: "asc" },
    take: limit,
    select: { id: true, departure: { select: { productId: true } } },
  });
  return rows.map((r) => ({ id: r.id, productId: r.departure.productId }));
}

/**
 * 만료된 미결제 예약 1건을 CANCELED_BY_AGENCY 로 전이한다. 좌석 반환은 transitionStatusTx 가
 * 같은 트랜잭션에서 처리하고, 그 전이의 compare-and-set 이 동시에 돈 워커끼리 좌석을 두 번
 * 돌려주는 것을 막는다.
 */
export async function expireUnpaidBooking(
  bookingId: string,
  now: Date = new Date(),
): Promise<"expired" | "skipped"> {
  try {
    return await db.$transaction(async (tx) => {
      // 목록을 읽은 뒤 결제됐거나 취소됐을 수 있으니 트랜잭션 안에서 다시 확인한다.
      const still = await tx.booking.findFirst({
        where: { id: bookingId, ...overdueUnpaidWhere(now) },
        select: { id: true },
      });
      if (!still) return "skipped" as const;
      await transitionStatusTx(tx, {
        bookingId,
        to: "CANCELED_BY_AGENCY",
        actor: "system:payment-expiry",
        reason: "결제 기한 만료",
      });
      return "expired" as const;
    });
  } catch (err) {
    if (err instanceof InvalidTransitionError) return "skipped";
    throw err;
  }
}
