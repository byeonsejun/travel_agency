import { StrictMode } from "react";
import { render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const replace = vi.fn();
const router = { replace }; // 실제 useRouter 처럼 렌더마다 같은 객체
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { ConfirmPayment } from "../ConfirmPayment";

let calls = 0;
const props = { bookingId: "b1", paymentKey: "pk_1", orderId: "b1__1", amount: 690000 };

describe("ConfirmPayment", () => {
  beforeEach(() => {
    replace.mockReset();
    calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        calls += 1;
        // 실제 fetch 처럼 abort 되면 AbortError 로 끝난다
        await new Promise((r) => setTimeout(r, 10));
        if (init?.signal?.aborted) throw new DOMException("aborted", "AbortError");
        return new Response(JSON.stringify({ status: "PAID" }), { status: 200 });
      }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  // 효과가 정리 → 다시 실행되면(StrictMode, Activity 숨김 → 다시 보임) 첫 요청은 abort 된다.
  // 다시 실행된 쪽이 승인을 이어 가지 않으면 "결제를 확인하는 중" 에서 영원히 멈춘다
  it("효과가 두 번 실행돼도 승인 결과로 예약 상세로 이동한다", async () => {
    render(
      <StrictMode>
        <ConfirmPayment {...props} />
      </StrictMode>,
    );
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/bookings/b1"));
  });

  it("효과가 다시 실행돼도 승인 요청은 한 번만 보낸다", async () => {
    render(
      <StrictMode>
        <ConfirmPayment {...props} />
      </StrictMode>,
    );
    await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    expect(calls).toBe(1);
  });
});
