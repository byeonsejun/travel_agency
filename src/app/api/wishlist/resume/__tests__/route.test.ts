import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  db: { wishlist: { upsert: vi.fn() }, product: { findFirst: vi.fn() } },
}));
vi.mock("@/features/auth/server", () => ({ auth: mocks.auth }));
vi.mock("@/shared/lib/db", () => ({ db: mocks.db }));

import { GET } from "../route";

const BASE = "https://app.test/api/wishlist/resume?productId=p1&returnTo=";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ user: { id: "u1" } });
  mocks.db.wishlist.upsert.mockResolvedValue({});
  // 다른 PR(위시리스트 DRAFT 차단)이 resume 에 상품 공개 확인을 넣어도 이 테스트가 깨지지 않게 미리 둔다.
  mocks.db.product.findFirst.mockResolvedValue({ id: "p1" });
});

describe("GET /api/wishlist/resume", () => {
  it("내부 경로로는 그대로 돌아간다", async () => {
    const res = await GET(new Request(BASE + encodeURIComponent("/products/p1")));
    expect(res.headers.get("location")).toBe("https://app.test/products/p1");
  });

  it.each(["%2F%5Cevil.example", "%2F%09%2Fevil.example", "%2F%0A%2Fevil.example", "%2F%2Fevil.example"])(
    "외부 origin 으로 풀리는 returnTo(%s)는 / 로 보낸다",
    async (bad) => {
      const res = await GET(new Request(BASE + bad));
      expect(res.status).toBe(307);
      expect(new URL(res.headers.get("location")!).origin).toBe("https://app.test");
      expect(res.headers.get("location")).toBe("https://app.test/");
    },
  );
});
