/**
 * 여행 완료 워커 — 귀국일이 지난 결제 예약을 COMPLETED 로 옮긴다(리뷰 작성 조건).
 * 다른 *-job 워커와 동형. 백그라운드 워커 레이어의 FSD 예외로 @/entities/* 직접 import 허용(ADR-0026/0030).
 */
import { listFinishedTrips, completeFinishedTrip } from "@/entities/booking";
import { logger, metrics } from "@/shared/lib/observability";

export interface FinishedTripBatchResult {
  processed: number;
  summary: Record<string, number>;
}

export async function processFinishedTrips(opts: { limit: number }): Promise<FinishedTripBatchResult> {
  const ids = await listFinishedTrips({ limit: opts.limit });
  const summary: Record<string, number> = {};
  for (const id of ids) {
    let outcome: string;
    try {
      outcome = await completeFinishedTrip(id);
    } catch (err) {
      outcome = "error";
      logger.error(
        "cron.trip_complete.unexpected_error",
        err instanceof Error ? err : new Error(String(err)),
        { bookingId: id },
      );
      metrics.incr("cron.trip_complete.unexpected_error");
    }
    summary[outcome] = (summary[outcome] ?? 0) + 1;
  }
  return { processed: ids.length, summary };
}
