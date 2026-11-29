"use server";

import { revalidatePath, updateTag } from "next/cache";
import { cookies } from "next/headers";
import { auth } from "@/features/auth/server";
import {
  createBooking,
  transitionStatus,
  computeTotalPrice,
} from "@/entities/booking";
import { buildOrderId } from "@/entities/payment";
import { tagDeparturesByProduct } from "@/entities/departure";
import { db } from "@/shared/lib/db";
import { withRateLimitAction } from "@/shared/lib/rate-limit";
import { parseGaClientId } from "@/shared/lib/analytics";
import { CheckoutFormSchema } from "../model/schemas";
import type { CheckoutFormInput } from "../model/schemas";
import { nextOrderSeq } from "./orderSeq";

// ── 반환 타입 ───────────────────────────────────────────────────
export type CheckoutActionSuccess = {
  type: "success";
  bookingId: string;
  orderId: string;
  amount: number;
  customerName: string;
  customerEmail: string | null;
  /** 결제 기한(ISO). 지나면 만료 워커가 예약을 취소하고 좌석을 돌려준다. */
  paymentDueAt: string | null;
};

export type CheckoutActionError = {
  type: "error";
  message: string;
  fieldErrors?: Record<string, string[]>;
};

export type CheckoutActionState = CheckoutActionSuccess | CheckoutActionError;

// ── Server Action (구현체) ──────────────────────────────────────
async function createCheckoutBookingImpl(
  _prevState: CheckoutActionState | null,
  input: CheckoutFormInput
): Promise<CheckoutActionState> {
  // Step 1: 인증 가드 (Backend R3-3)
  const session = await auth();
  if (!session?.user?.id) {
    return { type: "error", message: "Unauthorized — 로그인이 필요합니다" };
  }
  const userId = session.user.id;

  // Step 2: Zod 검증 (Backend R3-1 / Frontend R8: 클라 검증 불신)
  const parsed = CheckoutFormSchema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "form");
      (fieldErrors[key] ??= []).push(issue.message);
    }
    return { type: "error", message: "입력값을 확인해 주세요", fieldErrors };
  }
  const data = parsed.data;

  // Step 3: 가격 서버 재계산 — 클라이언트 입력 금액 절대 미신뢰 (Domain R6).
  //         productId는 booking 생성 후 PDP 캐시(ISR 3600s) 무효화에 사용.
  const departure = await db.departure.findUniqueOrThrow({
    where: { id: data.departureId },
    select: {
      priceAdult: true,
      priceChild: true,
      priceInfant: true,
      productId: true,
    },
  });
  const expectedTotalPrice = computeTotalPrice({
    priceAdult: departure.priceAdult,
    priceChild: departure.priceChild,
    priceInfant: departure.priceInfant,
    adultCount: data.adultCount,
    childCount: data.childCount,
    infantCount: data.infantCount,
  });

  // Step 3.5: GA4 client_id 스냅샷 (ADR-0062) — 서버 MP purchase/refund 를 이 브라우저
  //           세션에 귀속시키는 익명 키. 쿠키 없음(광고차단·동의 거부)이면 null, 예약은 무관하게 진행.
  const gaClientId = parseGaClientId((await cookies()).get("_ga")?.value);

  // Step 4: 예약 생성 (좌석 CAS 차감 + travelers + terms, 단일 Tx — Domain R1)
  let booking;
  try {
    booking = await createBooking({
      userId,
      departureId: data.departureId,
      adultCount: data.adultCount,
      childCount: data.childCount,
      infantCount: data.infantCount,
      expectedTotalPrice,
      travelers: data.travelers,
      termKeys: data.termKeys,
      notes: data.notes,
      gaClientId,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "예약 생성에 실패했습니다";
    return { type: "error", message };
  }

  // Step 5: RECEIVED → DEPARTURE_CONFIRMED 즉시 전이 (D1: MVP — 그룹 형성 비범위)
  //         assertTransition은 transitionStatus 내부에서 강제됨 (Domain R5)
  try {
    await transitionStatus({
      bookingId: booking.id,
      to: "DEPARTURE_CONFIRMED",
      actor: "system:checkout",
      reason: "checkout instant confirm",
    });
  } catch (err) {
    return {
      type: "error",
      message: "예약 상태 전이에 실패했습니다. 잠시 후 다시 시도해 주세요",
    };
  }

  // Step 6: orderId 생성 — 재시도 시 seq 증가로 PG 409 회피 (D3)
  const paymentCount = await db.payment.count({ where: { bookingId: booking.id } });
  const seq = nextOrderSeq(paymentCount);
  const orderId = buildOrderId(booking.id, seq);

  // Step 7: 고객 정보 추출 (BOOKER 우선, 없으면 첫 번째 여행자) — 결제창 표시용
  const booker =
    data.travelers.find((t) => t.role === "BOOKER") ?? data.travelers[0]!;
  const customerName = `${booker.firstNameEn} ${booker.lastNameEn}`;
  const customerEmail = booker.email ?? null;

  // Step 8: 좌석이 차감되었으므로 PDP 좌석표 캐시를 즉시 무효화한다.
  //   - updateTag(`product:${productId}:departures`)
  //       → getDeparturesByProduct use cache 엔트리 즉시 무효화(no-stale) → 다음 PDP 요청은 신선한 좌석 수.
  //   - revalidatePath(`/products/${productId}`) → 페이지 단위 보완.
  //   ADR-0053 §4: Next 16의 revalidateTag는 2-arg(cache profile) 강제 → 1-arg 복원 불가.
  //   updateTag(Server Action 전용, 1-arg)로 일원화 — stale-window 0이 좌석 정합성에 최선.
  //   타 사용자가 stale 좌석 수를 보고 매진 직전 예약을 시도하는 회귀를 차단(좌석 안전은 DB 가드).
  updateTag(tagDeparturesByProduct(departure.productId));
  revalidatePath(`/products/${departure.productId}`);

  return {
    type: "success",
    bookingId: booking.id,
    orderId,
    amount: booking.totalPrice,
    customerName,
    customerEmail,
    paymentDueAt: booking.paymentDueAt?.toISOString() ?? null,
  };
}

// ── Rate-limit 래퍼 ─────────────────────────────────────────────
// payment tier (10 req / 1 min).
// idStrategy를 userFirst로 재정의: 액션 자체에 auth 가드가 있어 미인증 시
// 우아한 에러를 반환한다. userOnly는 미인증 시 THROW → 500 이므로 사용 불가.
export const createCheckoutBooking = withRateLimitAction<
  [CheckoutActionState | null, CheckoutFormInput],
  CheckoutActionState
>(
  {
    tier: "payment",
    idStrategy: "userFirst",
    resolveUserId: async () => (await auth())?.user?.id ?? null,
    onBlock: (): CheckoutActionState => ({
      type: "error",
      message: "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.",
    }),
  },
  createCheckoutBookingImpl,
);
