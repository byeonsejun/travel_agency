/**
 * router.ts — 자연어 쿼리 → 구조화 필터 라우터 (spec §4).
 *
 * 분기: **`env.NODE_ENV !== "production"` 한 줄** (feedback_dev_external_io).
 *  - 비-프로덕션: 규칙 기반 추출기. 외부 호출·비용 0, 결정론.
 *  - 프로덕션: Anthropic(Claude Haiku) 구조화 JSON → parseRoutedQuery.
 *    타임아웃·API 오류·JSON/Zod 파싱 실패 시 규칙 추출기로 폴백 (Backend R7 / D7).
 *    (예전엔 cleanedQuery=q 로 떨어져, 실패하면 금액·기간 필터가 통째로 사라졌다.)
 *
 * 서버 전용(LLM 키·호출). features → entities/product barrel만 의존.
 */

import { env } from "@/shared/lib/env";
import { logger } from "@/shared/lib/observability";
import { expandGeoTerms } from "@/entities/product";
import {
  parseRoutedQuery,
  RoutedQuerySchema,
  type RoutedQuery,
} from "../model/schemas";
import type { ThemeKeywordsMap } from "@/shared/lib/tags";

/** 키워드 → 정규 태그(ProductTag.tag의 '#' 제외 표기) 매핑. */
export const THEME_KEYWORDS: ThemeKeywordsMap = {
  온천: "온천",
  료칸: "료칸",
  부모님: "부모님",
  효도: "부모님",
  가족: "가족",
  아이: "가족",
  허니문: "허니문",
  신혼: "허니문",
  휴양: "휴양",
  휴양지: "휴양",
  리조트: "리조트",
  풀빌라: "풀빌라",
  유럽: "유럽",
  가성비: "가성비",
  미식: "미식",
  맛집: "미식",
  라멘: "라멘",
  해변: "해변",
  바닷가: "해변",
  설경: "설경",
  노쇼핑: "노쇼핑",
  자유: "자유시간",
  프리미엄: "프리미엄",
  역사: "역사",
  문화: "문화",
  스노클링: "스노클링",
  // orphan 보강: 상품 태그는 있으나 키워드 매핑이 없던 정규태그.
  나홀로: "나홀로",
  혼자: "나홀로",
  근거리: "근거리",
  주말: "근거리",
  도심: "도심",
  시내: "도심",
};

const PRICE_RE = /(\d+)\s*만\s*원(?:\s*(?:이하|이내|미만|under))?/g;
const DURATION_RE = /(\d+)\s*박(?:\s*(\d+)\s*일)?/;

/**
 * 규칙 기반 추출기 (비-프로덕션 경로). 금액·기간 토큰은 cleanedQuery에서
 * 제거하고, 신호가 전혀 없으면 cleanedQuery는 원본 q(trim)로 폴백한다.
 */
export function ruleBasedRoute(q: string): RoutedQuery {
  const query = q.trim();

  let priceMax: number | undefined;
  const priceMatch = query.match(/(\d+)\s*만\s*원/);
  if (priceMatch) priceMax = Number(priceMatch[1]) * 10000;

  let durationNights: RoutedQuery["durationNights"];
  const durMatch = query.match(DURATION_RE);
  if (durMatch) {
    const nights = Number(durMatch[1]);
    durationNights = { min: nights, max: nights };
  }

  const tags: string[] = [];
  for (const [keyword, tag] of Object.entries(THEME_KEYWORDS)) {
    if (query.includes(keyword) && !tags.includes(tag)) tags.push(tag);
  }
  const themeTags = tags.length > 0 ? tags : undefined;

  const stripped = query
    .replace(PRICE_RE, " ")
    .replace(/(\d+)\s*박(?:\s*\d+\s*일)?/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const cleanedQuery = stripped.length > 0 ? stripped : query;

  const geo = expandGeoTerms(query);
  const geoTerms = geo.length > 0 ? geo : undefined;

  return { priceMax, durationNights, themeTags, geoTerms, cleanedQuery };
}

const LLM_SYSTEM_PROMPT =
  "너는 여행 검색 쿼리 분석기다. 사용자 한국어 자연어를 JSON으로만 응답한다. " +
  '형식: {"priceMax"?:number(원),"durationNights"?:{"min"?:number,"max"?:number},' +
  '"themeTags"?:string[],"places"?:string[],"cleanedQuery":string}. ' +
  "places는 사용자가 이름을 댄 여행지(도시·국가·지역·섬) 고유명사만, 쓴 그대로. " +
  "활동·테마·분위기(온천, 크루즈, 휴양 등)는 넣지 말고, 없으면 생략. " +
  "cleanedQuery는 임베딩용 정제 문장. 코드블록·설명 금지, JSON만.";

/**
 * 응답 텍스트에서 JSON 객체를 꺼낸다. Haiku 는 "코드블록 금지" 지시에도 ```json 펜스로 감싸고
 * (2026-12 실측 22/22), 가끔 앞뒤에 설명을 붙인다 → 첫 '{' 부터 마지막 '}' 까지만 파싱.
 */
export function extractJsonObject(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

/** 프로덕션 LLM 경로 — 타임아웃·API 오류·파싱 실패는 규칙 추출기로 폴백 (Backend R7). */
async function llmRoute(q: string): Promise<RoutedQuery> {
  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": env.ANTHROPIC_API_KEY ?? "DEV_ONLY",
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: "claude-haiku-4-5-20251001",
        max_tokens: 512,
        system: LLM_SYSTEM_PROMPT,
        messages: [{ role: "user", content: q }],
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: { type?: string; message?: string } } | null;
      logger.warn("search.router.fallback", {
        reason: "http",
        status: res.status,
        errorType: body?.error?.type,
        errorMessage: body?.error?.message?.slice(0, 200),
      });
      return ruleBasedRoute(q);
    }
    const data: unknown = await res.json();
    const text =
      (data as { content?: Array<{ text?: string }> }).content?.[0]?.text ?? "";
    const raw = extractJsonObject(text);
    if (raw === null || !RoutedQuerySchema.safeParse(raw).success) {
      logger.warn("search.router.fallback", { reason: "parse", responseLength: text.length });
      return ruleBasedRoute(q);
    }
    return parseRoutedQuery(raw, q);
  } catch (e) {
    // 타임아웃·네트워크 오류 등 — 라우터가 깨져도 검색은 항상 가능하고, 금액·기간은 규칙으로 지킨다 (D7).
    logger.warn("search.router.fallback", {
      reason: "exception",
      errorName: e instanceof Error ? e.name : typeof e,
      errorMessage: e instanceof Error ? e.message.slice(0, 200) : undefined,
    });
    return ruleBasedRoute(q);
  }
}

/** 상품 태그로 쓰이는 정규 태그 집합(THEME_KEYWORDS 의 값). */
const KNOWN_THEME_TAGS: ReadonlySet<string> = new Set(Object.values(THEME_KEYWORDS));

/**
 * Claude 결과와 규칙 추출 결과를 합친다.
 * - themeTags: Claude 는 "가족여행"·"조용함"처럼 상품 태그에 없는 말을 지어내므로 아는 태그만 남기고,
 *   규칙 추출기가 찾은 태그를 더한다(아는 태그가 없으면 undefined — 테마 가산점 비활성).
 * - 금액·기간: Claude 값 우선, 빠뜨렸으면 규칙 값.
 */
function mergeWithRules(llm: RoutedQuery, rules: RoutedQuery): RoutedQuery {
  const tags = new Set(rules.themeTags ?? []);
  for (const t of llm.themeTags ?? []) {
    const tag = t.replace(/^#/, "").trim();
    if (KNOWN_THEME_TAGS.has(tag)) tags.add(tag);
  }
  return {
    ...llm,
    priceMax: llm.priceMax ?? rules.priceMax,
    durationNights: llm.durationNights ?? rules.durationNights,
    themeTags: tags.size > 0 ? [...tags] : undefined,
  };
}

export async function routeQuery(q: string): Promise<RoutedQuery> {
  const rules = ruleBasedRoute(q);
  if (env.NODE_ENV !== "production") return rules;
  const routed = mergeWithRules(await llmRoute(q), rules);
  // geo는 결정론적 사전 지식 — LLM 환각에 맡기지 않고 항상 덮어쓴다.
  const geo = expandGeoTerms(q);
  return { ...routed, geoTerms: geo.length > 0 ? geo : undefined };
}
