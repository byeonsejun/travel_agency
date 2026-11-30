import { describe, it, expect, vi } from "vitest";
import { reserveSeats, InsufficientCapacityError, DepartureNotSellableError } from "../seatLock";

// 판매할 수 없는 출발편(상품 CLOSED/DRAFT, 지난 출발일)도 좌석이 차감되고 예약됐다
// (보안 감사 checkout:createBooking:unsellable-departure-bookable). 좌석 차감 UPDATE 하나에
// 판매 조건을 같이 넣어 원자적으로 막는다.
function makeTx(affected: number, departure: unknown = null) {
  return {
    $executeRaw: vi.fn().mockResolvedValue(affected),
    departure: { findUnique: vi.fn().mockResolvedValue(departure) },
  };
}
const sqlOf = (tx: ReturnType<typeof makeTx>) =>
  (tx.$executeRaw.mock.calls[0][0] as TemplateStringsArray).join("?");

describe("reserveSeats — 판매 가능 조건", () => {
  it("상품 PUBLISHED, 출발일 오늘(KST) 이후, 출발편 판매 상태를 같은 UPDATE 에서 확인한다", async () => {
    const tx = makeTx(1);
    await reserveSeats(tx as never, "d1", 2);
    const sql = sqlOf(tx);
    expect(sql).toContain(`p.status = 'PUBLISHED'`);
    expect(sql).toContain(`"departureDate" >= (NOW() AT TIME ZONE 'Asia/Seoul')::date`);
    expect(sql).toContain(`d.status IN ('SCHEDULED', 'CONFIRMED')`);
  });

  it("좌석이 모자라서 실패하면 InsufficientCapacityError", async () => {
    const tx = makeTx(0, { status: "SCHEDULED", sellable: true });
    tx.departure.findUnique.mockResolvedValue({
      status: "SCHEDULED",
      departureDate: new Date(Date.now() + 30 * 86400_000),
      product: { status: "PUBLISHED" },
    });
    await expect(reserveSeats(tx as never, "d1", 2)).rejects.toBeInstanceOf(InsufficientCapacityError);
  });

  it.each([
    ["상품 CLOSED", { status: "SCHEDULED", departureDate: new Date(Date.now() + 30 * 86400_000), product: { status: "CLOSED" } }],
    ["상품 DRAFT", { status: "SCHEDULED", departureDate: new Date(Date.now() + 30 * 86400_000), product: { status: "DRAFT" } }],
    ["지난 출발일", { status: "SCHEDULED", departureDate: new Date(Date.now() - 2 * 86400_000), product: { status: "PUBLISHED" } }],
    ["취소된 출발편", { status: "CANCELED", departureDate: new Date(Date.now() + 30 * 86400_000), product: { status: "PUBLISHED" } }],
  ])("%s 이면 DepartureNotSellableError", async (_label, dep) => {
    const tx = makeTx(0, dep);
    await expect(reserveSeats(tx as never, "d1", 1)).rejects.toBeInstanceOf(DepartureNotSellableError);
  });
});
