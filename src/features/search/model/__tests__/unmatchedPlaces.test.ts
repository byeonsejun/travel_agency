/**
 * unmatchedPlaces.test.ts — 사용자가 이름을 댄 여행지 중 결과에 없는 것 골라내기.
 *
 * 하이브리드 검색은 늘 가장 가까운 상품을 돌려주므로 "남극 크루즈"에도 푸켓이 나온다.
 * 결과를 숨기지는 않고(막연한 검색어도 점수가 낮아 기준선으로는 못 거른다), 이름 댄 장소가
 * 결과 어디에도 없을 때만 "그 상품은 없다"고 안내하기 위한 판정이다.
 */
import { describe, expect, it } from "vitest";
import { findUnmatchedPlaces } from "../unmatchedPlaces";

const card = (title: string, destination: string) => ({ title, destination });
const PHUKET = card("푸켓 풀빌라 허니문 5박7일", "푸켓, 태국");
const TOKYO = card("도쿄·하코네 온천 4박5일", "도쿄, 일본");
const DANANG = card("다낭 가족 풀빌라 4박5일", "다낭, 베트남");
// 실제 gazetteer 대신 필요한 만큼만 펼치는 가짜 확장기
const expand = (q: string) => (q.includes("동남아") ? ["태국", "푸켓", "베트남", "다낭"] : q.includes("일본") ? ["일본", "도쿄"] : []);

describe("findUnmatchedPlaces", () => {
  it("장소를 말하지 않았으면 안내할 것이 없다", () => {
    expect(findUnmatchedPlaces(undefined, [PHUKET], expand)).toEqual([]);
    expect(findUnmatchedPlaces([], [PHUKET], expand)).toEqual([]);
  });

  it("말한 장소가 어떤 결과의 목적지·제목에도 없으면 그 장소를 돌려준다", () => {
    expect(findUnmatchedPlaces(["남극"], [PHUKET, TOKYO], expand)).toEqual(["남극"]);
  });

  it("목적지에 그대로 있으면 안내하지 않는다", () => {
    expect(findUnmatchedPlaces(["일본"], [PHUKET, TOKYO], expand)).toEqual([]);
  });

  it("제목에만 있는 지명(하코네)도 있는 것으로 친다", () => {
    expect(findUnmatchedPlaces(["하코네"], [TOKYO], expand)).toEqual([]);
  });

  it("권역 이름(동남아)은 펼친 하위 지명으로 확인한다", () => {
    expect(findUnmatchedPlaces(["동남아"], [DANANG], expand)).toEqual([]);
  });

  it("여러 장소 중 없는 것만, 말한 순서대로, 중복 없이", () => {
    expect(findUnmatchedPlaces(["하와이", "도쿄", "하와이", "제주도"], [TOKYO], expand)).toEqual(["하와이", "제주도"]);
  });

  it("대소문자는 구분하지 않는다", () => {
    expect(findUnmatchedPlaces(["PARIS"], [card("Paris city", "Paris, France")], expand)).toEqual([]);
  });
});
