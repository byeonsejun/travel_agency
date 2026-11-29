/**
 * 아직 돌려줄 돈이 남아 있을 수 있는 결제 상태.
 * PAID 만 보면 재량 환불·여행자 일부 취소 뒤(PARTIAL_CANCELED)의 예약이 "결제 전 취소"로
 * 분류돼 잔액이 환불되지 않는다. 예약 취소 경로는 모두 이 목록으로 결제를 찾는다.
 * (CANCELED 는 refundedAmount ≥ amount 일 때만 되므로 돌려줄 잔액이 없다.)
 */
export const REFUNDABLE_PAYMENT_STATUSES = ["PAID", "PARTIAL_CANCELED"] as const;

/** 잔여 환불가능액 = amount − refundedAmount (0 하한). 순수 함수. */
export function refundableAmount(p: { amount: number; refundedAmount: number }): number {
  return Math.max(p.amount - p.refundedAmount, 0);
}
