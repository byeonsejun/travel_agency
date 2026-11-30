import { Prisma } from "@prisma/client";

export class InsufficientCapacityError extends Error {
  constructor(public readonly departureId: string) {
    // 체크아웃이 이 메시지를 그대로 보여 준다 — 내부 ID 대신 고객용 안내.
    super("남은 좌석이 부족해요. 인원을 줄이거나 다른 출발일을 선택해 주세요.");
    this.name = "InsufficientCapacityError";
  }
}

/** 판매 중이 아닌 출발편(상품 비공개·판매 종료, 지난 출발일, 취소·마감)에 예약하려 할 때. */
export class DepartureNotSellableError extends Error {
  constructor(public readonly departureId: string) {
    super("예약할 수 없는 출발편입니다. 상품 페이지에서 다른 출발일을 선택해 주세요.");
    this.name = "DepartureNotSellableError";
  }
}

/** 오늘 날짜(KST)를 YYYY-MM-DD 로. Departure.departureDate 는 @db.Date(UTC 자정)라 문자열 비교가 정확하다. */
function todayKst(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(now);
}

// R1: 좌석 차감은 raw SQL CAS — findUnique→검사→update(TOCTOU) 패턴 금지
// 판매 가능 조건(상품 PUBLISHED, 출발일 오늘 이후, 출발편 판매 상태)을 좌석 차감과 같은 UPDATE 에
// 넣어 원자적으로 확인한다. 예전엔 출발편 status 만 봐서, 판매 종료(CLOSED)·초안(DRAFT) 상품과
// 지난 출발일도 예약됐다(보안 감사 checkout:createBooking:unsellable-departure-bookable).
export async function reserveSeats(
  tx: Prisma.TransactionClient,
  departureId: string,
  totalSeats: number
): Promise<void> {
  const affected = await tx.$executeRaw`
    UPDATE "Departure" d
    SET "bookedSeats" = d."bookedSeats" + ${totalSeats},
        "version" = d."version" + 1,
        "updatedAt" = NOW()
    FROM "Product" p
    WHERE d.id = ${departureId}
      AND p.id = d."productId"
      AND p.status = 'PUBLISHED'
      AND d."departureDate" >= (NOW() AT TIME ZONE 'Asia/Seoul')::date
      AND d.status IN ('SCHEDULED', 'CONFIRMED')
      AND d.capacity >= d."bookedSeats" + ${totalSeats}
  `;
  if (affected === 0) {
    // 실패 이유를 사용자에게 구분해 알려 준다(매진 vs 판매 불가). 판정 자체는 위 UPDATE 가 끝냈다.
    const dep = await tx.departure.findUnique({
      where: { id: departureId },
      select: { status: true, departureDate: true, product: { select: { status: true } } },
    });
    const sellable =
      !!dep &&
      dep.product.status === "PUBLISHED" &&
      (dep.status === "SCHEDULED" || dep.status === "CONFIRMED") &&
      dep.departureDate.toISOString().slice(0, 10) >= todayKst(new Date());
    if (!sellable) throw new DepartureNotSellableError(departureId);
    throw new InsufficientCapacityError(departureId);
  }
}

export async function releaseSeats(
  tx: Prisma.TransactionClient,
  departureId: string,
  totalSeats: number
): Promise<void> {
  await tx.$executeRaw`
    UPDATE "Departure"
    SET "bookedSeats" = GREATEST("bookedSeats" - ${totalSeats}, 0),
        "version" = "version" + 1,
        "updatedAt" = NOW()
    WHERE id = ${departureId}
  `;
}
