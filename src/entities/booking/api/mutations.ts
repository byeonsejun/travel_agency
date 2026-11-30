import { Prisma, type Booking } from "@prisma/client";
import { db } from "@/shared/lib/db";
import { CreateBookingSchema } from "../model/schemas";
import type { CreateBookingInput } from "../model/schemas";
import { assertTransition, shouldReturnSeats, InvalidTransitionError } from "../model/transitions";
import type { BookingStatus } from "@prisma/client";
import { computeTotalPrice } from "./pricing";
import { reserveSeats, releaseSeats } from "./seatLock";
import { ForbiddenError, PriceMismatchError } from "./errors";
import { emailJobForTransition } from "../model/emailPolicy";
import { paymentDueAtFrom } from "../model/paymentHold";
import { enqueueEmailJob } from "@/shared/lib/email-job/enqueue";
import { analyticsJobForTransition } from "../model/analyticsPolicy";
import { enqueueAnalyticsJob } from "@/shared/lib/analytics-job/enqueue";
import { assignPaxTypes, assertPaxCategories } from "../model/paxAssignment";
import { encrypt } from "@/shared/lib/crypto";
import { resolvePenaltyPolicyKey, getActivePenaltyTiers } from "@/entities/penalty-policy";

export async function createBooking(input: CreateBookingInput): Promise<Booking> {
  // R3-1: 입력 검증
  const data = CreateBookingSchema.parse(input);

  // R6: 가격 서버 재계산 — 클라이언트 입력값 신뢰 금지
  const departure = await db.departure.findUniqueOrThrow({
    where: { id: data.departureId },
    select: {
      priceAdult: true,
      priceChild: true,
      priceInfant: true,
      departureDate: true,
      penaltyPolicyKey: true,
      product: { select: { penaltyPolicyKey: true } },
    },
  });
  // 승객 구분은 클라이언트 신고를 믿지 않고 출발일 기준 만 나이로 확인한다(가격이 구분에 달려 있음).
  assertPaxCategories({
    birthDates: data.travelers.map((t) => t.birthDate),
    adultCount: data.adultCount,
    childCount: data.childCount,
    infantCount: data.infantCount,
    departureDate: departure.departureDate,
  });

  const totalPrice = computeTotalPrice({
    priceAdult: departure.priceAdult,
    priceChild: departure.priceChild,
    priceInfant: departure.priceInfant,
    adultCount: data.adultCount,
    childCount: data.childCount,
    infantCount: data.infantCount,
  });
  if (totalPrice !== data.expectedTotalPrice) {
    throw new PriceMismatchError(totalPrice, data.expectedTotalPrice);
  }

  // 위약금 정책 스냅샷 해소 — Tx 밖에서 조회(외부 IO를 Tx 내부에 포함시키지 않음)
  const policyKey = resolvePenaltyPolicyKey(
    departure.product.penaltyPolicyKey ?? null,
    departure.penaltyPolicyKey ?? null,
  );
  const { version: policyVersion } = await getActivePenaltyTiers(policyKey);

  // pax 배정 — index를 key로 assignPaxTypes 호출 후 역매핑
  const assignments = assignPaxTypes({
    travelers: data.travelers.map((t, i) => ({ key: String(i), birthDate: t.birthDate })),
    adultCount: data.adultCount,
    childCount: data.childCount,
    infantCount: data.infantCount,
    priceAdult: departure.priceAdult,
    priceChild: departure.priceChild,
    priceInfant: departure.priceInfant,
    totalPrice,
  });
  const assignByIndex = new Map(assignments.map((a) => [a.key, a]));

  // R1: 좌석 차감 + booking + travelers + event를 단일 트랜잭션
  const totalSeats = data.adultCount + data.childCount; // infant는 좌석 미차감
  return db.$transaction(async (tx) => {
    await reserveSeats(tx, data.departureId, totalSeats);

    const booking = await tx.booking.create({
      data: {
        userId: data.userId,
        departureId: data.departureId,
        adultCount: data.adultCount,
        childCount: data.childCount,
        infantCount: data.infantCount,
        totalPrice,
        status: "RECEIVED",
        // 좌석을 차감한 바로 이 트랜잭션에서 결제 기한을 건다. 기한이 지나면 만료 워커가
        // 취소하고 좌석을 돌려준다(model/paymentHold).
        paymentDueAt: paymentDueAtFrom(new Date()),
        notes: data.notes,
        penaltyPolicyKey: policyKey,
        penaltyPolicyVersion: policyVersion,
        gaClientId: data.gaClientId ?? null,
        travelers: {
          create: data.travelers.map((t, i) => ({
            role: t.role ?? "TRAVELER",
            lastNameEn: t.lastNameEn,
            firstNameEn: t.firstNameEn,
            gender: t.gender,
            birthDate: t.birthDate,
            passportNo: t.passportNo ? encrypt(t.passportNo) : t.passportNo,
            expireDate: t.expireDate,
            phone: t.phone,
            email: t.email,
            paxType: assignByIndex.get(String(i))!.paxType,
            unitPrice: assignByIndex.get(String(i))!.unitPrice,
          })),
        },
        terms: {
          create: [
            ...data.termKeys.map((key) => ({ termKey: key, termVersion: "1" })),
            { termKey: policyKey, termVersion: String(policyVersion) },
          ],
        },
      },
    });

    // R8: BookingEvent append-only
    await tx.bookingEvent.create({
      data: {
        bookingId: booking.id,
        fromState: null,
        toState: "RECEIVED",
        actor: `user:${data.userId}`,
        reason: "booking created",
      },
    });

    return booking;
  });
}

interface TransitionStatusInput {
  bookingId: string;
  to: BookingStatus;
  actor: string;
  reason?: string;
  /** 사가가 좌석을 이미 정밀 환원한 경우 true — terminal 전이의 전체 환원 이중집행 방지. */
  skipSeatReturn?: boolean;
}

/**
 * tx 수용 코어 — 외부 트랜잭션(배치 fan-out 등)에 합류 가능. [ADR-0028]
 * Prisma 인터랙티브 트랜잭션은 중첩 불가이므로, 배치 단일 tx 안에서 booking
 * 전이를 수행하려면 자체 $transaction을 여는 transitionStatus 대신 이 코어를 쓴다.
 */
export async function transitionStatusTx(
  tx: Prisma.TransactionClient,
  { bookingId, to, actor, reason, skipSeatReturn }: TransitionStatusInput
): Promise<Booking> {
  const current = await tx.booking.findUniqueOrThrow({
    where: { id: bookingId },
  });

  // R5: 화이트리스트 검증 — 직접 할당 금지
  assertTransition(current.status, to);

  const cancelData =
    to === "CANCELED_BY_USER" || to === "CANCELED_BY_AGENCY"
      ? { canceledAt: new Date(), cancelReason: reason ?? null }
      : {};

  // 상태 compare-and-set: 위에서 읽은 status 가 그대로일 때만 바꾼다. 동시에 들어온 두 전이가
  // 같은 status 를 읽어도 행 잠금 뒤 한쪽만 성공하고, 진 쪽은 P2025 로 끝난다. 좌석 반환을 이
  // 성공 뒤로 옮겨서, 같은 예약의 좌석이 두 번 돌아가지 않게 한다.
  let updated: Booking;
  try {
    updated = await tx.booking.update({
      where: { id: bookingId, status: current.status },
      data: { status: to, ...cancelData },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") {
      throw new InvalidTransitionError(current.status, to);
    }
    throw err;
  }

  // R7: 취소 전이 시 좌석 환원 (보상 트랜잭션). 사가가 정밀 환원했으면 스킵(이중환원 방지).
  if (!skipSeatReturn && shouldReturnSeats(current.status, to)) {
    await releaseSeats(
      tx,
      current.departureId,
      current.adultCount + current.childCount
    );
  }

  // R8: BookingEvent append
  await tx.bookingEvent.create({
    data: {
      bookingId,
      fromState: current.status,
      toState: to,
      actor,
      reason: reason ?? null,
    },
  });

  // 트랜잭셔널 아웃박스: 거래 종료 메일을 같은 Tx에 원자적으로 적재 (유실 0).
  const emailDescriptor = emailJobForTransition(current.status, to, bookingId);
  if (emailDescriptor) {
    await enqueueEmailJob(tx, { ...emailDescriptor, bookingId });
  }

  // GA4 purchase 아웃박스 (ADR-0062): PAID 전이와 같은 Tx 에 적재 → 결제 확정과 원자적(유실 0).
  // MP 발송(외부 IO)은 cron 워커가 Tx 밖에서 수행.
  const analyticsDescriptor = analyticsJobForTransition(current.status, to, bookingId);
  if (analyticsDescriptor) {
    await enqueueAnalyticsJob(tx, { ...analyticsDescriptor, bookingId, occurredAt: new Date() });
  }

  return updated;
}

// 자체 트랜잭션 래퍼 — 단건 전이 기존 호출부 동작 불변(DRY).
export async function transitionStatus(
  input: TransitionStatusInput
): Promise<Booking> {
  return db.$transaction((tx) => transitionStatusTx(tx, input));
}

/**
 * 배치 fan-out용 — 미결제 예약을 외부 tx 안에서 즉시 CANCELED_BY_AGENCY 전이.
 * actor는 전체 문자열("admin:<id>")을 그대로 받는다(오케스트레이터가 구성).
 */
export async function cancelBookingByAgencyTx(
  tx: Prisma.TransactionClient,
  { bookingId, actor, reason }: { bookingId: string; actor: string; reason?: string }
): Promise<Booking> {
  return transitionStatusTx(tx, {
    bookingId,
    to: "CANCELED_BY_AGENCY",
    actor,
    reason,
  });
}

interface CancelInput {
  bookingId: string;
  userId: string;
  reason?: string;
}

export async function cancelBookingByUser({
  bookingId,
  userId,
  reason,
}: CancelInput): Promise<Booking> {
  const booking = await db.booking.findUniqueOrThrow({
    where: { id: bookingId },
  });

  // 소유권 검증
  if (booking.userId !== userId) {
    throw new ForbiddenError("본인의 예약만 취소할 수 있습니다");
  }

  return transitionStatus({
    bookingId,
    to: "CANCELED_BY_USER",
    actor: `user:${userId}`,
    reason,
  });
}

interface AgencyCancelInput {
  bookingId: string;
  adminId: string; // 권한 검증은 features 레이어에서 이미 수행됨(R3-3) — actor 기록용
  reason?: string;
}

/**
 * 관리자 직권 예약 취소.
 *
 * 권한 게이트(ADMIN role) 검증은 호출 측(features/admin-booking-cancel)이
 * auth() 직후 수행한다. 이 함수는 검증 통과를 전제로 booking을
 * CANCELED_BY_AGENCY로 전이하고 BookingEvent를 append한다.
 * 좌석 환원은 transitionStatus 내 shouldReturnSeats가 자동 처리.
 */
export async function cancelBookingByAgency({
  bookingId,
  adminId,
  reason,
}: AgencyCancelInput): Promise<Booking> {
  return transitionStatus({
    bookingId,
    to: "CANCELED_BY_AGENCY",
    actor: `admin:${adminId}`,
    reason,
  });
}
