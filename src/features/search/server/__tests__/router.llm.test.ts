/**
 * router.llm.test.ts — 프로덕션 경로(Claude 라우터)가 사용자가 말한 여행지(places)를 읽어 오는지.
 * 외부 호출은 fetch 스텁으로 대신한다.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/shared/lib/env", () => ({
  env: { NODE_ENV: "production", ANTHROPIC_API_KEY: "test-key" },
}));
const warn = vi.hoisted(() => vi.fn());
vi.mock("@/shared/lib/observability", () => ({ logger: { warn } }));

import { routeQuery } from "../router";

function stubClaudeText(text: string, status = 200) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(new Response(JSON.stringify({ content: [{ text }] }), { status })),
  );
}
const stubClaude = (json: unknown) => stubClaudeText(JSON.stringify(json));

afterEach(() => {
  vi.unstubAllGlobals();
  warn.mockReset();
});

describe("routeQuery(production) — places", () => {
  it("Claude 가 돌려준 여행지 이름을 그대로 싣는다", async () => {
    stubClaude({ cleanedQuery: "남극 크루즈 펭귄", places: ["남극"] });
    const r = await routeQuery("남극 크루즈 펭귄");
    expect(r.places).toEqual(["남극"]);
  });

  it("geoTerms 는 Claude 가 아니라 사전으로 정한다(기존 동작 유지)", async () => {
    stubClaude({ cleanedQuery: "일본 온천", places: ["일본"] });
    const r = await routeQuery("일본 온천");
    expect(r.places).toEqual(["일본"]);
    expect(r.geoTerms).toEqual(expect.arrayContaining(["일본", "도쿄"]));
  });

  it("places 형식이 깨졌으면 버리고 검색은 계속한다", async () => {
    stubClaude({ cleanedQuery: "남극", places: "남극" });
    const r = await routeQuery("남극");
    expect(r.places).toBeUndefined();
    expect(r.cleanedQuery).toBe("남극");
  });
});

// 실제 Claude Haiku 는 "코드블록 금지" 지시에도 응답을 ```json 펜스로 감싼다(2026-12 실측 22/22).
// 그대로 JSON.parse 하면 매번 실패해 운영 검색이 금액·기간·테마 해석 없이 돌았다
// ("50만원 이하"에 499만원 상품까지 노출).
describe("routeQuery(production) — Claude 응답 파싱", () => {
  it("```json 코드블록으로 감싼 응답도 읽는다", async () => {
    stubClaudeText('```json\n{"priceMax":500000,"durationNights":{"min":2,"max":2},"cleanedQuery":"여행"}\n```');
    const r = await routeQuery("50만원 이하 2박3일 여행");
    expect(r.priceMax).toBe(500000);
    expect(r.durationNights).toEqual({ min: 2, max: 2 });
  });

  it("JSON 앞뒤에 설명이 붙어도 읽는다", async () => {
    stubClaudeText('다음과 같습니다:\n{"priceMax":1000000,"cleanedQuery":"여행"}\n참고하세요.');
    expect((await routeQuery("100만원 이하 여행")).priceMax).toBe(1000000);
  });

  it("응답을 못 읽으면 원문 검색이 아니라 규칙 기반 해석으로 떨어진다(금액·기간은 지킨다)", async () => {
    stubClaudeText("죄송하지만 이해하지 못했어요");
    const r = await routeQuery("50만원 이하 2박3일 온천");
    expect(r.priceMax).toBe(500000);
    expect(r.durationNights).toEqual({ min: 2, max: 2 });
    expect(r.themeTags).toEqual(expect.arrayContaining(["온천"]));
  });

  it("API 오류여도 규칙 기반 해석으로 떨어진다", async () => {
    stubClaudeText("", 529);
    expect((await routeQuery("50만원 이하 여행")).priceMax).toBe(500000);
  });
});

// 파싱이 고쳐지면서 Claude 의 themeTags 가 운영에서 처음 쓰이게 됐다. Claude 는 "가족여행"·"조용함"처럼
// 상품 태그에 없는 말을 지어내므로, 아는 태그만 남기고 규칙 추출기가 찾은 태그와 합친다.
describe("routeQuery(production) — themeTags 정규화", () => {
  it("상품 태그 사전에 없는 태그는 버리고, 규칙 추출기가 찾은 태그를 더한다", async () => {
    stubClaude({ cleanedQuery: "가족 여행", themeTags: ["가족여행", "온천", "펭귄"] });
    const r = await routeQuery("100만원 이하 가족 여행");
    expect(r.themeTags?.toSorted()).toEqual(["가족", "온천"].toSorted());
  });

  it("아는 태그가 하나도 없으면 themeTags 는 비운다", async () => {
    stubClaude({ cleanedQuery: "남극 크루즈", themeTags: ["크루즈", "펭귄"] });
    expect((await routeQuery("남극 크루즈 펭귄")).themeTags).toBeUndefined();
  });

  it("금액·기간은 Claude 가 빠뜨리면 규칙 추출기 값으로 채운다", async () => {
    stubClaude({ cleanedQuery: "여행" });
    const r = await routeQuery("50만원 이하 2박3일 여행");
    expect(r.priceMax).toBe(500000);
    expect(r.durationNights).toEqual({ min: 2, max: 2 });
  });
});

// 실패를 조용히 삼키면 운영에서 해석이 꺼져도 아무도 모른다(5월~12월이 그랬다).
// 규칙 기반으로 넘어갈 때 이유를 남긴다. 검색어 원문(사용자 입력)은 남기지 않는다.
describe("routeQuery(production) — 대체 경로로 넘어간 이유를 로그로 남긴다", () => {
  it("API 오류: 상태 코드와 Anthropic 오류 종류", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ type: "error", error: { type: "rate_limit_error", message: "slow down" } }), { status: 429 }),
      ),
    );
    await routeQuery("남극 여행");
    expect(warn).toHaveBeenCalledWith("search.router.fallback", expect.objectContaining({ reason: "http", status: 429, errorType: "rate_limit_error" }));
    expect(JSON.stringify(warn.mock.calls)).not.toContain("남극");
  });

  it("응답을 못 읽었을 때", async () => {
    stubClaudeText("이해하지 못했어요");
    await routeQuery("여행");
    expect(warn).toHaveBeenCalledWith("search.router.fallback", expect.objectContaining({ reason: "parse" }));
  });

  it("네트워크 오류·타임아웃", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new DOMException("timed out", "TimeoutError")));
    await routeQuery("여행");
    expect(warn).toHaveBeenCalledWith("search.router.fallback", expect.objectContaining({ reason: "exception", errorName: "TimeoutError" }));
  });

  it("성공하면 남기지 않는다", async () => {
    stubClaude({ cleanedQuery: "여행" });
    await routeQuery("여행");
    expect(warn).not.toHaveBeenCalled();
  });
});
