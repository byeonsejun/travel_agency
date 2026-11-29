/**
 * 미결제 예약이 좌석을 잡아 둘 수 있는 시간.
 *
 * 결제는 예약 직후 결제창에서만 이뤄지고 "나중에 결제" 화면은 없다. 기한이 없으면 결제창을
 * 닫고 떠난 예약이 좌석을 영원히 잡아, 한 계정이 결제 없이 출발편을 매진시킬 수 있었다
 * (보안 감사 checkout:createBooking:unpaid-seat-hold-no-expiry). 기한이 지난 예약은 크론의
 * 만료 워커(shared/lib/booking-hold)가 취소하고 좌석을 돌려준다.
 */
export const PAYMENT_HOLD_MINUTES = 30;

export function paymentDueAtFrom(now: Date): Date {
  return new Date(now.getTime() + PAYMENT_HOLD_MINUTES * 60_000);
}
