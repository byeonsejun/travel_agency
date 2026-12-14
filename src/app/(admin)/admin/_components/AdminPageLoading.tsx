// admin 화면 로딩 골격 — 각 화면 폴더의 loading.tsx 가 이것을 그대로 내보낸다.
//
// 왜 화면 폴더마다 loading.tsx 가 필요한가:
// admin layout 의 <Suspense> 와 admin/loading.tsx 는 모두 admin 화면끼리 *공유*하는 구간에 있다.
// 화면 사이를 이동하면 공유 구간 아래만 다시 그려지므로 그 경계는 쓰이지 않고, 다음 화면의
// 데이터가 다 올 때까지 클릭이 멈춘 것처럼 보인다(Next 16 instant navigation 검증 경고).
// 그래서 경계를 각 화면 자기 폴더에 둔다. layout 의 <main> 안에 들어가므로 본문 자리만 채운다.
export function AdminPageLoading() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="불러오는 중">
      <div className="h-7 w-48 animate-pulse rounded bg-card" />
      <div className="h-72 animate-pulse rounded-xl border border-border bg-card" />
    </div>
  );
}
