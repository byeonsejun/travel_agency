"use client";

import { useState } from "react";
import { loadTossPayments, ANONYMOUS } from "@tosspayments/tosspayments-sdk";

type Props = {
  bookingId: string;
  orderId: string;
  amount: number;
  customerName: string;
  customerEmail: string | null;
  clientKey: string;
  devFallback: boolean;
};

export function PaymentWidget({
  bookingId,
  orderId,
  amount,
  customerName,
  customerEmail,
  clientKey,
  devFallback,
}: Props) {
  const [isPaying, setIsPaying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // clientKey 누락 시 결제 비활성 + 안내 (런타임 크래시 금지, Task 7 명세)
  if (!clientKey) {
    return (
      <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-6 text-center">
        <p className="text-sm font-medium text-destructive">결제를 진행할 수 없습니다.</p>
        <p className="mt-1 text-xs text-destructive">
          결제 설정이 누락되었습니다. 관리자에게 문의해 주세요.
        </p>
      </div>
    );
  }

  // useEffect 미사용 — SDK 로드/결제창 호출은 사용자 클릭 핸들러에서만 (Frontend R7)
  async function handlePayClick() {
    if (isPaying) return;
    setIsPaying(true);
    setError(null);

    // 비-프로덕션: 실제 토스 샌드박스 결제창을 건너뛰고 success redirect를
    // 직접 시뮬레이션. 토스가 successUrl로 넘겨주는 것과 동일한 파라미터
    // 형태(paymentKey/orderId/amount)로 이동 → /success → ConfirmPayment
    // → /api/payments/confirm → localhost Mock 승인까지 엔드투엔드 검증.
    if (devFallback) {
      const params = new URLSearchParams({
        paymentKey: `dev_mock_${Date.now()}`,
        orderId,
        amount: String(amount),
      });
      // 토스 결제창이 successUrl 로 보내는 것과 같게 전체 페이지 이동으로 흉내 낸다(router.push 아님)
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign(
        `/bookings/${bookingId}/success?${params.toString()}`,
      );
      return;
    }

    try {
      const tossPayments = await loadTossPayments(clientKey);
      const payment = tossPayments.payment({ customerKey: ANONYMOUS });

      // Redirect 방식: successUrl/failUrl로 페이지 이동 → 이후 코드 실행 안됨
      await payment.requestPayment({
        method: "CARD",
        amount: { currency: "KRW", value: amount },
        orderId,
        orderName: "패키지 여행 예약",
        successUrl: `${window.location.origin}/bookings/${bookingId}/success`,
        failUrl: `${window.location.origin}/bookings/${bookingId}/failed`,
        customerName,
        customerEmail,
      });
    } catch (err) {
      // 사용자 취소(PAY_PROCESS_CANCELED) 또는 SDK 오류 — redirect 미발생 시만 도달
      const message =
        err instanceof Error ? err.message : "결제창 실행에 실패했습니다";
      setError(message);
      setIsPaying(false);
    }
  }

  return (
    <div className="space-y-6 rounded-xl border border-border bg-card p-6">
      <div>
        <p className="text-sm text-muted-foreground">결제 금액</p>
        <p className="mt-1 text-2xl font-bold text-foreground">
          {amount.toLocaleString("ko-KR")}원
        </p>
        <p className="mt-1 text-sm text-muted-foreground">{customerName} 고객님</p>
        <p className="mt-0.5 text-xs text-muted-foreground">주문번호: {orderId}</p>
      </div>

      {error && (
        <p role="alert" className="rounded-lg bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </p>
      )}

      <button
        type="button"
        onClick={handlePayClick}
        disabled={isPaying}
        aria-label="토스페이먼츠 결제창 열기"
        className="w-full rounded-xl bg-primary py-3 font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-60"
      >
        {isPaying ? "결제창 열기 중..." : `${amount.toLocaleString("ko-KR")}원 결제하기`}
      </button>

      {devFallback && (
        <p className="text-center text-xs text-amber-600">
          개발 모드: 실제 토스 결제창 없이 결제 성공을 시뮬레이션합니다.
        </p>
      )}
    </div>
  );
}
