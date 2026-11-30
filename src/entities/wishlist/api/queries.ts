import { db } from "@/shared/lib/db";
import type { WishlistItemWithProduct } from "../model/types";

// 상품 상세(getProductById)와 같은 공개 기준: DRAFT 만 숨긴다(판매 종료 CLOSED 는 보임).
// 공개했다가 DRAFT 로 되돌린 상품의 수정 중 내용이 위시리스트로 새지 않게 한다.
const VISIBLE_PRODUCT = { status: { not: "DRAFT" as const } };

// 마이페이지용. 최신 찜 순으로 Product 카드 데이터를 함께 조인.
export async function listMyWishlist(
  userId: string
): Promise<WishlistItemWithProduct[]> {
  const rows = await db.wishlist.findMany({
    where: { userId, product: VISIBLE_PRODUCT },
    orderBy: { createdAt: "desc" },
    select: {
      productId: true,
      createdAt: true,
      product: {
        select: {
          id: true,
          title: true,
          destination: true,
          durationNights: true,
          durationDays: true,
          heroImageUrl: true,
          basePriceAdult: true,
          aiSummary: true,
          tags: { select: { tag: true } },
        },
      },
    },
  });

  return rows.map((r) => ({
    productId: r.productId,
    createdAt: r.createdAt,
    product: { ...r.product },
  }));
}

// 상품 목록 페이지에서 카드별 inWishlist 표시를 N+1 없이 계산하기 위한 헬퍼.
// productId Set 만 받아 ProductCardList 에서 ids.has(p.id) 로 룩업.
export async function getMyWishlistProductIds(
  userId: string
): Promise<Set<string>> {
  const rows = await db.wishlist.findMany({
    where: { userId, product: VISIBLE_PRODUCT },
    select: { productId: true },
  });
  return new Set(rows.map((r) => r.productId));
}

// 상품 상세 페이지처럼 단일 productId 만 체크.
export async function isInWishlist(
  userId: string,
  productId: string
): Promise<boolean> {
  const row = await db.wishlist.findUnique({
    where: { userId_productId: { userId, productId } },
    select: { id: true },
  });
  return row !== null;
}

// 헤더 뱃지용 카운트. UserNavIsland 가 /api/wishlist/count 로 client-fetch
// 하므로 매 mount 시 fresh. toggleWishlistAction 의 revalidatePath(returnTo)
// 후 island 가 다음 mount 때 자동 동기화 → 별도 캐시 태깅 불필요.
export async function countMyWishlist(userId: string): Promise<number> {
  return db.wishlist.count({ where: { userId, product: VISIBLE_PRODUCT } });
}
