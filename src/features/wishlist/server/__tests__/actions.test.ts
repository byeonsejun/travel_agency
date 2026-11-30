import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  revalidatePath: vi.fn(),
  db: {
    wishlist: { findUnique: vi.fn(), create: vi.fn(), delete: vi.fn() },
    product: { findFirst: vi.fn() },
  },
}));
vi.mock("@/features/auth/server", () => ({ auth: mocks.auth }));
vi.mock("@/shared/lib/db", () => ({ db: mocks.db }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(() => { throw new Error("NEXT_REDIRECT"); }) }));

import { toggleWishlistAction } from "../actions";

function form(productId: string) {
  const f = new FormData();
  f.set("productId", productId);
  f.set("returnTo", "/products/p1");
  return f;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ user: { id: "u1" } });
  mocks.db.wishlist.findUnique.mockResolvedValue(null);
});

describe("toggleWishlistAction", () => {
  it("보이는 상품이면 찜을 추가한다", async () => {
    mocks.db.product.findFirst.mockResolvedValue({ id: "p1" });
    await toggleWishlistAction(form("p1"));
    expect(mocks.db.product.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "p1", status: { not: "DRAFT" } } }),
    );
    expect(mocks.db.wishlist.create).toHaveBeenCalledWith({ data: { userId: "u1", productId: "p1" } });
  });

  it("DRAFT(또는 없는) 상품이면 찜을 만들지 않는다", async () => {
    mocks.db.product.findFirst.mockResolvedValue(null);
    await toggleWishlistAction(form("draft1"));
    expect(mocks.db.wishlist.create).not.toHaveBeenCalled();
  });

  it("이미 찜한 행은 상품 상태와 상관없이 지울 수 있다", async () => {
    mocks.db.wishlist.findUnique.mockResolvedValue({ id: "w1" });
    await toggleWishlistAction(form("draft1"));
    expect(mocks.db.wishlist.delete).toHaveBeenCalledWith({ where: { id: "w1" } });
    expect(mocks.db.product.findFirst).not.toHaveBeenCalled();
  });
});
