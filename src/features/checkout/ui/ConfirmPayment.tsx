"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

type ConfirmState = "pending" | "success" | "failed";

type Props = {
  bookingId: string;
  paymentKey: string;
  orderId: string;
  amount: number; // 원 단위 정수
};

type ConfirmResult = { ok: boolean; status: number; data: { status?: string; failureMessage?: string; error?: string } };

export function ConfirmPayment({ bookingId, paymentKey, orderId, amount }: Props) {
  const router = useRouter();
  // single-flight: 승인 요청은 컴포넌트당 한 번만 보낸다(D4 — 백엔드도 멱등).
  // 효과가 정리 → 다시 실행되면(React StrictMode, <Activity> 숨김 → 다시 보임) 새로 보내지 않고
  // 이미 보낸 요청을 이어받는다. 예전에는 정리 때 요청을 abort 하고 다시 실행된 쪽은 "이미 보냄"으로
  // 건너뛰어, 화면이 "결제를 확인하는 중"에서 멈췄다. abort 해도 서버의 승인은 멈추지 않으므로 끊지 않는다
  const requestRef = useRef<Promise<ConfirmResult> | null>(null);
  const [state, setState] = useState<ConfirmState>("pending");

  useEffect(() => {
    let cancelled = false;

    requestRef.current ??= fetch("/api/payments/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paymentKey, orderId, amount }),
    }).then(async (res) => ({ ok: res.ok, status: res.status, data: await res.json().catch(() => ({})) }));

    requestRef.current.then(
      ({ ok, status, data }) => {
        if (cancelled) return; // unmount 후 setState · 이동 금지 (Frontend R2-5)
        if (ok && data.status === "PAID") {
          setState("success");
          router.replace(`/bookings/${bookingId}`);
        } else {
          const reason = data.failureMessage ?? data.error ?? `HTTP ${status}`;
          setState("failed");
          router.replace(`/bookings/${bookingId}/failed?reason=${encodeURIComponent(reason)}`);
        }
      },
      () => {
        if (cancelled) return;
        setState("failed");
        router.replace(`/bookings/${bookingId}/failed?reason=${encodeURIComponent("결제 승인 오류")}`);
      },
    );

    return () => {
      cancelled = true; // 결과만 버린다. 요청은 끊지 않는다(위 주석)
    };
  }, [bookingId, paymentKey, orderId, amount, router]);

  return (
    <div className="flex flex-col items-center justify-center gap-4 py-16 text-center">
      {state === "pending" && (
        <>
          <div
            className="h-10 w-10 animate-spin rounded-full border-4 border-primary/30 border-t-primary"
            role="status"
            aria-label="결제 확인 중"
          />
          <p className="text-sm text-muted-foreground">결제를 확인하는 중입니다...</p>
        </>
      )}
      {state === "success" && (
        <p className="text-sm text-muted-foreground">결제가 완료되었습니다. 예약 상세 페이지로 이동 중...</p>
      )}
      {state === "failed" && (
        <p className="text-sm text-destructive">결제에 실패했습니다. 실패 페이지로 이동 중...</p>
      )}
    </div>
  );
}
