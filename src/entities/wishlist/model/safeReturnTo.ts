import { safeCallbackPath } from "@/shared/lib/security";

// returnTo 파라미터를 신뢰할 수 없는 사용자 입력으로 간주하고 같은 origin 의 절대 경로만 허용.
// 예전엔 "//" 와 "/" 아님만 걸러서 "/\\evil", "/<TAB>/evil" 이 통과해 외부로 리다이렉트됐다.
// 로그인 callbackUrl 과 같은 판정을 쓰도록 공용 가드에 맡긴다.
export function safeReturnTo(input: string | undefined | null): string {
  return safeCallbackPath(input, "/");
}
