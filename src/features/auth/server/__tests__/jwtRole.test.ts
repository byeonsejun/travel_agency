import { describe, it, expect, vi } from "vitest";
import { refreshTokenRole, ROLE_RECHECK_MS } from "../jwtRole";

// ADMIN 역할이 로그인 때 JWT 에 고정되고, 이후 DB 에서 강등·삭제돼도 30일 롤링 세션 동안 유지됐다
// (보안 감사 auth/jwt-role-frozen-at-signin-no-revocation). 짧은 간격으로 DB 역할을 다시 읽는다.
const T0 = 1_800_000_000_000;

describe("refreshTokenRole", () => {
  it("로그인 시 user 의 역할과 확인 시각을 기록한다(DB 조회 없음)", async () => {
    const findRole = vi.fn();
    const t = await refreshTokenRole({ token: {}, user: { id: "u1", role: "ADMIN" }, now: T0, findRole });
    expect(t).toEqual({ id: "u1", role: "ADMIN", roleCheckedAt: T0 });
    expect(findRole).not.toHaveBeenCalled();
  });

  it("마지막 확인 뒤 5분이 안 지났으면 DB 를 보지 않는다", async () => {
    const findRole = vi.fn();
    const token = { id: "u1", role: "ADMIN" as const, roleCheckedAt: T0 };
    const t = await refreshTokenRole({ token, now: T0 + ROLE_RECHECK_MS - 1, findRole });
    expect(t).toBe(token);
    expect(findRole).not.toHaveBeenCalled();
  });

  it("5분이 지나면 DB 역할로 덮어쓴다(강등 반영)", async () => {
    const findRole = vi.fn().mockResolvedValue("CUSTOMER");
    const t = await refreshTokenRole({
      token: { id: "u1", role: "ADMIN", roleCheckedAt: T0 },
      now: T0 + ROLE_RECHECK_MS,
      findRole,
    });
    expect(findRole).toHaveBeenCalledWith("u1");
    expect(t).toEqual({ id: "u1", role: "CUSTOMER", roleCheckedAt: T0 + ROLE_RECHECK_MS });
  });

  it("확인 시각이 없는 예전 토큰은 바로 DB 를 본다", async () => {
    const findRole = vi.fn().mockResolvedValue("ADMIN");
    await refreshTokenRole({ token: { id: "u1", role: "ADMIN" }, now: T0, findRole });
    expect(findRole).toHaveBeenCalledOnce();
  });

  it("사용자가 삭제됐으면 null — Auth.js 가 세션 쿠키를 지운다", async () => {
    const findRole = vi.fn().mockResolvedValue(null);
    const t = await refreshTokenRole({ token: { id: "u1", role: "ADMIN", roleCheckedAt: 0 }, now: T0, findRole });
    expect(t).toBeNull();
  });
});
