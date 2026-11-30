import { describe, it, expect } from "vitest";
import { isPastDateKst } from "../kstDate";

// 날짜(@db.Date, UTC 자정)가 오늘(KST)보다 이전이면 "출발함". 출발 당일은 아직 출발 전으로 본다.
describe("isPastDateKst", () => {
  // 2026-11-30 10:00 KST = 2026-11-30T01:00Z
  const now = new Date("2026-11-30T01:00:00Z");
  it("출발일이 어제면 출발함", () => {
    expect(isPastDateKst(new Date("2026-11-29T00:00:00Z"), now)).toBe(true);
  });
  it("출발 당일은 출발 전(당일 취소는 위약금 정책대로)", () => {
    expect(isPastDateKst(new Date("2026-11-30T00:00:00Z"), now)).toBe(false);
  });
  it("UTC 로는 아직 전날이어도 KST 날짜로 판단한다", () => {
    // 2026-11-30 08:00 KST = 2026-11-29T23:00Z. 출발일 11-29 는 KST 기준 어제다.
    expect(isPastDateKst(new Date("2026-11-29T00:00:00Z"), new Date("2026-11-29T23:00:00Z"))).toBe(true);
  });
});
