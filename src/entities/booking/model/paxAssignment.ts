import type { PaxType } from "@prisma/client";

/**
 * 승객 구분 나이 기준 — 출발일 기준 만 나이. 항공·국외여행에서 흔히 쓰는 기준을 따른다.
 * 만 12세 미만은 아동(CHILD), 만 2세 미만은 유아(INFANT), 나머지는 성인(ADULT).
 * 예전엔 생년월일을 정렬에만 써서, 성인을 아동으로 신고해 아동 요금으로 결제할 수 있었다
 * (보안 감사 checkout:createBooking:client-asserted-pax-category).
 */
export const CHILD_MAX_AGE = 12;
export const INFANT_MAX_AGE = 2;

/** at 시점의 만 나이. birthDate·departureDate 모두 날짜(UTC 자정)라 UTC 성분으로 계산한다. */
function ageAt(birth: Date, at: Date): number {
  let age = at.getUTCFullYear() - birth.getUTCFullYear();
  const m = at.getUTCMonth() - birth.getUTCMonth();
  if (m < 0 || (m === 0 && at.getUTCDate() < birth.getUTCDate())) age--;
  return age;
}

export function derivePaxType(birthDate: Date, departureDate: Date): PaxType {
  const age = ageAt(birthDate, departureDate);
  if (age < INFANT_MAX_AGE) return "INFANT";
  if (age < CHILD_MAX_AGE) return "CHILD";
  return "ADULT";
}

export class PaxCategoryMismatchError extends Error {
  constructor(expected: { adult: number; child: number }, infantAged: number) {
    super(
      infantAged > 0
        ? "만 2세 미만 여행자는 영아로 신청해 주세요."
        : `출발일 기준 나이로 보면 성인 ${expected.adult}명, 아동(만 12세 미만) ${expected.child}명이에요. 인원 구분을 다시 확인해 주세요.`,
    );
    this.name = "PaxCategoryMismatchError";
  }
}

/**
 * 좌석을 차지하는 여행자(성인·아동)의 생년월일로 구분을 다시 계산해, 신고한 인원 수와 다르면 거절한다.
 * 영아는 여행자 정보 없이 인원 수로만 받으므로 여기서 확인할 대상이 없다.
 */
export function assertPaxCategories(input: {
  birthDates: Date[];
  adultCount: number;
  childCount: number;
  departureDate: Date;
}): void {
  let adult = 0;
  let child = 0;
  let infant = 0;
  for (const b of input.birthDates) {
    const t = derivePaxType(b, input.departureDate);
    if (t === "ADULT") adult++;
    else if (t === "CHILD") child++;
    else infant++;
  }
  if (infant > 0 || adult !== input.adultCount || child !== input.childCount) {
    throw new PaxCategoryMismatchError({ adult, child }, infant);
  }
}

export interface PaxAssignmentInput {
  travelers: { key: string; birthDate: Date }[];
  adultCount: number;
  childCount: number;
  infantCount: number;
  priceAdult: number;
  priceChild: number;
  priceInfant: number;
  totalPrice: number;
}

export interface PaxAssignment {
  key: string;
  paxType: PaxType;
  unitPrice: number;
}

/**
 * 여행자를 나이 많은 순으로 정렬해 booking 카운트(adult/child/infant)에 그리디 배정.
 * unitPrice는 departure 단가 스냅샷; Σ가 totalPrice와 다르면(가격 드리프트) 차액을
 * 첫 ADULT(없으면 첫 CHILD, 없으면 첫 INFANT)에 가감해 불변식 Σ unitPrice == totalPrice를 강제.
 * 순수 함수 — 입력 배열 비변이([...].sort).
 */
export function assignPaxTypes(input: PaxAssignmentInput): PaxAssignment[] {
  const { travelers, adultCount, childCount, infantCount } = input;
  const total = adultCount + childCount + infantCount;
  if (travelers.length !== total) {
    throw new Error(
      `pax count mismatch: travelers=${travelers.length} counts=${total}`
    );
  }

  const sorted = [...travelers].sort(
    (a, b) => a.birthDate.getTime() - b.birthDate.getTime()
  );

  const buckets: { paxType: PaxType; count: number; price: number }[] = [
    { paxType: "ADULT", count: adultCount, price: input.priceAdult },
    { paxType: "CHILD", count: childCount, price: input.priceChild },
    { paxType: "INFANT", count: infantCount, price: input.priceInfant },
  ];

  const assignments: PaxAssignment[] = [];
  let idx = 0;
  for (const b of buckets) {
    for (let i = 0; i < b.count; i++) {
      assignments.push({
        key: sorted[idx].key,
        paxType: b.paxType,
        unitPrice: b.price,
      });
      idx++;
    }
  }

  // 잔차 보정: Σ unitPrice == totalPrice 강제
  const sum = assignments.reduce((s, a) => s + a.unitPrice, 0);
  const diff = input.totalPrice - sum;
  if (diff !== 0) {
    const target =
      assignments.find((a) => a.paxType === "ADULT") ??
      assignments.find((a) => a.paxType === "CHILD") ??
      assignments[0];
    if (target) {
      target.unitPrice += diff;
    }
  }

  return assignments;
}
