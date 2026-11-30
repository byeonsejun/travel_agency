import { describe, it, expect } from "vitest";
import { assignPaxTypes, derivePaxType, assertPaxCategories, PaxCategoryMismatchError } from "../paxAssignment";

const prices = { priceAdult: 1000, priceChild: 600, priceInfant: 0 };

describe("assignPaxTypes", () => {
  it("나이 많은 순으로 adult→child→infant 그리디 배정", () => {
    const result = assignPaxTypes({
      travelers: [
        { key: "young", birthDate: new Date("2020-01-01") },
        { key: "old", birthDate: new Date("1990-01-01") },
        { key: "mid", birthDate: new Date("2015-01-01") },
      ],
      adultCount: 1,
      childCount: 1,
      infantCount: 1,
      ...prices,
      totalPrice: 1600,
    });
    const byKey = Object.fromEntries(result.map((r) => [r.key, r]));
    expect(byKey.old.paxType).toBe("ADULT");
    expect(byKey.old.unitPrice).toBe(1000);
    expect(byKey.mid.paxType).toBe("CHILD");
    expect(byKey.mid.unitPrice).toBe(600);
    expect(byKey.young.paxType).toBe("INFANT");
    expect(byKey.young.unitPrice).toBe(0);
  });

  it("Σ unitPrice == totalPrice 불변식 (가격 드리프트 잔차를 첫 ADULT에 보정)", () => {
    // 현재가 합 1600이지만 과거 결제 totalPrice가 1700(드리프트) → 차액 +100을 ADULT에
    const result = assignPaxTypes({
      travelers: [
        { key: "a", birthDate: new Date("1990-01-01") },
        { key: "c", birthDate: new Date("2015-01-01") },
      ],
      adultCount: 1,
      childCount: 1,
      infantCount: 0,
      ...prices,
      totalPrice: 1700,
    });
    const sum = result.reduce((s, r) => s + r.unitPrice, 0);
    expect(sum).toBe(1700);
    const adult = result.find((r) => r.paxType === "ADULT")!;
    expect(adult.unitPrice).toBe(1100); // 1000 + 100 잔차
  });

  it("traveler 수 ≠ 카운트 합이면 throw", () => {
    expect(() =>
      assignPaxTypes({
        travelers: [{ key: "a", birthDate: new Date("1990-01-01") }],
        adultCount: 1,
        childCount: 1,
        infantCount: 0,
        ...prices,
        totalPrice: 1600,
      })
    ).toThrow(/count mismatch/i);
  });
});

// 출발일 기준 만 나이: 만 12세 미만 아동, 만 2세 미만 유아 (보안 감사 checkout:createBooking:client-asserted-pax-category)
describe("derivePaxType", () => {
  const dep = new Date("2027-06-01T00:00:00Z");
  it("출발일에 만 12세가 되면 성인, 하루 모자라면 아동", () => {
    expect(derivePaxType(new Date("2015-06-01T00:00:00Z"), dep)).toBe("ADULT");
    expect(derivePaxType(new Date("2015-06-02T00:00:00Z"), dep)).toBe("CHILD");
  });
  it("출발일에 만 2세가 되면 아동, 하루 모자라면 유아", () => {
    expect(derivePaxType(new Date("2025-06-01T00:00:00Z"), dep)).toBe("CHILD");
    expect(derivePaxType(new Date("2025-06-02T00:00:00Z"), dep)).toBe("INFANT");
  });
  it("성인 생년월일은 성인", () => {
    expect(derivePaxType(new Date("1985-01-01T00:00:00Z"), dep)).toBe("ADULT");
  });
});

describe("assertPaxCategories", () => {
  const dep = new Date("2027-06-01T00:00:00Z");
  const adult = new Date("1985-01-01T00:00:00Z");
  const child = new Date("2020-01-01T00:00:00Z");
  it("신고한 성인·아동 수가 생년월일과 맞으면 통과", () => {
    expect(() =>
      assertPaxCategories({ birthDates: [adult, child], adultCount: 1, childCount: 1, infantCount: 0, departureDate: dep }),
    ).not.toThrow();
  });
  it("성인 생년월일을 아동으로 신고하면 거절한다", () => {
    // 감사 재현: 1985년생 3명을 성인 1·아동 2 로 신고해 2200원(정가 3000원)에 결제됐다.
    expect(() =>
      assertPaxCategories({ birthDates: [adult, adult, adult], adultCount: 1, childCount: 2, infantCount: 0, departureDate: dep }),
    ).toThrow(PaxCategoryMismatchError);
  });
  it("아동 생년월일을 성인으로 신고해도 거절한다(요금 구분은 양방향으로 정확해야 함)", () => {
    expect(() =>
      assertPaxCategories({ birthDates: [adult, child], adultCount: 2, childCount: 0, infantCount: 0, departureDate: dep }),
    ).toThrow(PaxCategoryMismatchError);
  });
  it("영아는 생년월일이 만 2세 미만이고 영아로 신고했을 때만 통과", () => {
    const infant = new Date("2026-12-01T00:00:00Z");
    expect(() =>
      assertPaxCategories({ birthDates: [adult, infant], adultCount: 1, childCount: 0, infantCount: 1, departureDate: dep }),
    ).not.toThrow();
    // 만 2세 미만을 아동으로 신고 → 거절
    expect(() =>
      assertPaxCategories({ birthDates: [adult, infant], adultCount: 1, childCount: 1, infantCount: 0, departureDate: dep }),
    ).toThrow(PaxCategoryMismatchError);
    // 아동 나이를 영아로 신고 → 거절
    expect(() =>
      assertPaxCategories({ birthDates: [adult, child], adultCount: 1, childCount: 0, infantCount: 1, departureDate: dep }),
    ).toThrow(PaxCategoryMismatchError);
  });
});
