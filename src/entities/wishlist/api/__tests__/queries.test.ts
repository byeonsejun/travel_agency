import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  db: { wishlist: { findMany: vi.fn(), count: vi.fn() } },
}));
vi.mock("@/shared/lib/db", () => ({ db: mocks.db }));

import { listMyWishlist, getMyWishlistProductIds, countMyWishlist } from "../queries";

// 공개했다가 DRAFT 로 되돌린 상품은 상세(getProductById)에선 숨는데, 위시리스트는 수정 중인
// 제목·가격·이미지를 그대로 보여 줬다(보안 감사 wishlist-draft-product-visibility). 같은 기준으로 숨긴다.
const VISIBLE = { userId: "u1", product: { status: { not: "DRAFT" } } };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.db.wishlist.findMany.mockResolvedValue([]);
  mocks.db.wishlist.count.mockResolvedValue(0);
});

describe("wishlist 조회는 DRAFT 상품을 뺀다", () => {
  it("listMyWishlist", async () => {
    await listMyWishlist("u1");
    expect(mocks.db.wishlist.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: VISIBLE }));
  });
  it("getMyWishlistProductIds", async () => {
    await getMyWishlistProductIds("u1");
    expect(mocks.db.wishlist.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: VISIBLE }));
  });
  it("countMyWishlist", async () => {
    await countMyWishlist("u1");
    expect(mocks.db.wishlist.count).toHaveBeenCalledWith({ where: VISIBLE });
  });
});
