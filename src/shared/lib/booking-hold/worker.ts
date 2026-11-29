/**
 * 미결제 좌석 점유 만료 워커 — 결제 기한이 지난 예약을 취소하고 좌석을 돌려준다.
 * email/refund 워커와 동형(shared/lib/*-job/worker.ts). 백그라운드 워커 레이어의 FSD 예외로
 * @/entities/* 직접 import 허용(ADR-0026/0030 선례).
 */
import { revalidateTag } from "next/cache";
import { listOverdueUnpaidBookings, expireUnpaidBooking } from "@/entities/booking";
import { tagDeparturesByProduct } from "@/entities/departure";
import { logger, metrics } from "@/shared/lib/observability";

export interface BookingHoldBatchResult {
  processed: number;
  summary: Record<string, number>;
}

export async function processExpiredBookingHolds(opts: {
  limit: number;
}): Promise<BookingHoldBatchResult> {
  const due = await listOverdueUnpaidBookings({ limit: opts.limit });
  const summary: Record<string, number> = {};
  const releasedProducts = new Set<string>();

  for (const b of due) {
    let outcome: string;
    try {
      outcome = await expireUnpaidBooking(b.id);
      if (outcome === "expired") releasedProducts.add(b.productId);
    } catch (err) {
      // 격리: 한 건의 예외가 나머지 만료를 막지 않게.
      outcome = "error";
      logger.error(
        "cron.booking_hold.unexpected_error",
        err instanceof Error ? err : new Error(String(err)),
        { bookingId: b.id },
      );
      metrics.incr("cron.booking_hold.unexpected_error");
    }
    summary[outcome] = (summary[outcome] ?? 0) + 1;
  }

  // 좌석이 돌아온 상품의 출발편 좌석표 캐시(use cache 1h)를 무효화한다. 그대로 두면 상품
  // 페이지가 최대 1시간 매진으로 보인다. 실제 좌석 판정은 reserveSeats 의 DB 가드라 정합성과는 무관.
  for (const productId of releasedProducts) {
    try {
      revalidateTag(tagDeparturesByProduct(productId), "max");
    } catch (err) {
      logger.error(
        "cron.booking_hold.revalidate_failed",
        err instanceof Error ? err : new Error(String(err)),
        { productId },
      );
    }
  }

  if (summary.expired) metrics.incr("cron.booking_hold.expired");
  return { processed: due.length, summary };
}
