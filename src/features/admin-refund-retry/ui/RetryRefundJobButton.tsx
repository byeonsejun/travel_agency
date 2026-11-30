import { Button } from "@/shared/ui/button";
import { retryRefundJobAction } from "../server/actions";

/** 실패한 환불 작업 한 건을 다시 대기시키는 버튼(서버 액션 form — 클라이언트 JS 불필요). */
export function RetryRefundJobButton({ jobId }: { jobId: string }) {
  return (
    <form action={retryRefundJobAction}>
      <input type="hidden" name="jobId" value={jobId} />
      <Button type="submit" variant="outline" size="sm">
        재시도
      </Button>
    </form>
  );
}
