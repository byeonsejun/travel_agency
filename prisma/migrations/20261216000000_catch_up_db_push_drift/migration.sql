-- db push 로만 반영되고 마이그레이션 파일이 없던 변경을 따라잡는다 (2026-12-16).
-- 기준점 + 기존 마이그레이션을 빈 DB 에 적용한 결과를 schema.prisma 와 비교해 남은 차이다.
-- 운영·로컬은 이미 db push 로 반영돼 있으므로 몇 번 실행해도 결과가 같게 썼다.
--
-- (참고) 비교 결과에 나오는 "product_embedding_vector_idx 삭제"는 Prisma 가 ivfflat 인덱스를
-- 모르기 때문에 나오는 것이라 넣지 않는다. 그 인덱스는 20260519000000 마이그레이션이 만든다.

-- RefundJob.actor: 환불을 시작한 주체(선택값). bda9400 에서 db push 로 추가.
ALTER TABLE "RefundJob" ADD COLUMN IF NOT EXISTS "actor" TEXT;

-- DepartureCancellation.updatedAt: 스키마는 @updatedAt(앱이 값을 채움)이라 DB 기본값이 없다.
ALTER TABLE "DepartureCancellation" ALTER COLUMN "updatedAt" DROP DEFAULT;
