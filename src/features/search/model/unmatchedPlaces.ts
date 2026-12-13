/**
 * unmatchedPlaces.ts — 사용자가 이름을 댄 여행지 중, 검색 결과 어디에도 없는 것을 고른다.
 *
 * 하이브리드 검색은 항상 가장 가까운 상품을 돌려주므로 "남극 크루즈"에도 푸켓이 나온다.
 * 점수 기준선으로 거르면 "조용히 쉬고 싶어" 같은 막연한 검색어의 좋은 결과까지 숨는다
 * (막연한 검색어가 없는 여행지 검색어보다 코사인이 낮다 — search-eval 코퍼스로 확인).
 * 그래서 결과는 그대로 두고, 말한 장소가 결과에 없을 때만 그 사실을 알린다.
 *
 * 순수 함수. 지명 펼치기(권역 → 국가·도시)는 호출부가 gazetteer 를 넘긴다.
 */
type PlaceCard = { title: string; destination: string };

export function findUnmatchedPlaces(
  places: readonly string[] | undefined,
  results: readonly PlaceCard[],
  expand: (place: string) => string[],
): string[] {
  if (!places || places.length === 0) return [];
  const haystacks = results.map((r) => `${r.title} ${r.destination}`.toLowerCase());
  const out: string[] = [];
  for (const place of places) {
    if (out.includes(place)) continue;
    const terms = [place, ...expand(place)].map((t) => t.toLowerCase());
    const found = haystacks.some((h) => terms.some((t) => h.includes(t)));
    if (!found) out.push(place);
  }
  return out;
}
