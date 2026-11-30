import type { UserRole } from "@prisma/client";
import type { DefaultSession } from "next-auth";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      role: UserRole;
    } & DefaultSession["user"];
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    id?: string;
    role?: UserRole;
    /** 마지막으로 DB 의 User.role 을 확인한 시각(ms). features/auth/server/jwtRole 참고. */
    roleCheckedAt?: number;
  }
}
