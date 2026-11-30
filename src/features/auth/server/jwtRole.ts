import type { JWT } from "next-auth/jwt";
import type { UserRole } from "@prisma/client";

/** DB 역할을 다시 확인하는 간격. 강등·삭제가 늦어도 이 시간 안에 반영된다. */
export const ROLE_RECHECK_MS = 5 * 60 * 1000;

/**
 * jwt 콜백의 역할 부분. 예전엔 로그인 때 넣은 role 을 그대로 두어서, DB 에서 관리자를 강등하거나
 * 삭제해도 30일 롤링 세션 동안 ADMIN 이 유지됐다(Auth.js 가 세션을 읽을 때마다 만료를 늘려 다시 서명).
 * 이제 ROLE_RECHECK_MS 마다 DB 의 User.role 을 다시 읽어 덮어쓰고, 사용자가 없으면 null 을 돌려
 * 세션을 끝낸다(Auth.js 는 null 이면 세션 쿠키를 지운다).
 *
 * 이 콜백은 Node 런타임에서만 돈다. 미들웨어는 getToken 으로 쿠키를 읽기만 하므로, 미들웨어가 보는
 * role 은 다음 쿠키 재발급 때 갱신된다. 그 사이는 page 의 requireAdmin()·액션의 auth() 가 이 콜백의
 * 결과로 막는다.
 */
export async function refreshTokenRole({
  token,
  user,
  now,
  findRole,
}: {
  token: JWT;
  user?: { id?: string; role?: UserRole } | null;
  now: number;
  findRole: (userId: string) => Promise<UserRole | null>;
}): Promise<JWT | null> {
  if (user) {
    return { ...token, id: user.id, role: user.role, roleCheckedAt: now };
  }
  if (typeof token.id !== "string") return token;
  const last = typeof token.roleCheckedAt === "number" ? token.roleCheckedAt : 0;
  if (now - last < ROLE_RECHECK_MS) return token;

  const role = await findRole(token.id);
  if (role === null) return null;
  return { ...token, role, roleCheckedAt: now };
}
