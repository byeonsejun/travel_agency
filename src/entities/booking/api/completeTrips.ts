import type { Prisma } from "@prisma/client";
import { db } from "@/shared/lib/db";
import { todayKst } from "@/shared/lib/kstDate";
import { transitionStatusTx } from "./mutations";
import { InvalidTransitionError } from "../model/transitions";

/**
 * 귀국일이 지난(KST 기준 다음 날부터) 결제 예약 판정.
 * 진행 중인 환불(PENDING/IN_PROGRESS)이 있으면 건너뛴다 — 완료로 바꾼 뒤 그 환불이 정산되면
 * 취소 전이가 막혀 결제와 예약 상태가 어긋난다. 환불이 끝나면 다음 실행 때 다시 판단한다.
 */
export function finishedTripWhere(now: Date): Prisma.BookingWhereInput {
  return {
    status: { in: ["PAID", "READY"] },
    departure: { returnDate: { lt: new Date(`${todayKst(now)}T00:00:00Z`) } },
    refundJobs: { none: { status: { in: ["PENDING", "IN_PROGRESS"] } } },
  };
}

export async function listFinishedTrips({
  limit,
  now = new Date(),
}: {
  limit: number;
  now?: Date;
}): Promise<string[]> {
  const rows = await db.booking.findMany({
    where: finishedTripWhere(now),
    orderBy: { departure: { returnDate: "asc" } },
    take: limit,
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/** 끝난 여행 1건을 COMPLETED 로 전이한다. 전이의 compare-and-set 이 동시 실행을 막는다. */
export async function completeFinishedTrip(
  bookingId: string,
  now: Date = new Date(),
): Promise<"completed" | "skipped"> {
  try {
    return await db.$transaction(async (tx) => {
      const still = await tx.booking.findFirst({
        where: { id: bookingId, ...finishedTripWhere(now) },
        select: { id: true },
      });
      if (!still) return "skipped" as const;
      await transitionStatusTx(tx, {
        bookingId,
        to: "COMPLETED",
        actor: "system:trip-complete",
        reason: "귀국일 경과",
      });
      return "completed" as const;
    });
  } catch (err) {
    if (err instanceof InvalidTransitionError) return "skipped";
    throw err;
  }
}
