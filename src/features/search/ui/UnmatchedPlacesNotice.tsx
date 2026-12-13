/**
 * 사용자가 이름을 댄 여행지가 결과에 없을 때, 결과 위에 띄우는 안내.
 * 결과는 숨기지 않는다 — 가장 가까운 상품을 "대안"으로 보여 주되, 그 여행지 상품처럼 보이지 않게 한다.
 * 서버 컴포넌트(상태·이벤트 없음).
 */
export function UnmatchedPlacesNotice({ places }: { places: string[] }) {
  if (places.length === 0) return null;
  const names = places.map((p) => `‘${p}’`).join(", ");
  return (
    <div role="status" className="mb-6 rounded-xl border border-border bg-muted/50 px-4 py-3 text-sm">
      <p className="font-semibold text-foreground">{names} 여행 상품은 아직 없어요.</p>
      <p className="mt-0.5 text-muted-foreground">대신 이런 여행은 어떠세요?</p>
    </div>
  );
}
