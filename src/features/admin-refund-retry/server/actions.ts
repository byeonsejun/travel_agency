"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { auth } from "@/features/auth/server";
import { requeueFailedRefundJob } from "@/entities/payment";

const RetrySchema = z.object({ jobId: z.string().cuid() });

/**
 * /admin/refund-jobs 의 실패 행 "재시도". 출발편 일괄 취소에 속하지 않는 환불(고객 취소, 여행자 일부
 * 취소, 재량 환불)은 예전엔 영구 실패하면 다시 시도할 화면이 없었다. 원장 예약까지 다시 잡는
 * requeueFailedRefundJob 으로 PENDING 에 돌려놓으면 다음 크론이 처리한다.
 */
export async function retryRefundJobAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (session?.user?.role !== "ADMIN") redirect("/");

  const parsed = RetrySchema.safeParse({ jobId: formData.get("jobId") });
  if (!parsed.success) redirect("/admin/refund-jobs?status=FAILED");

  const result = await requeueFailedRefundJob(parsed.data.jobId);
  revalidatePath("/admin/refund-jobs");
  redirect(`/admin/refund-jobs?status=FAILED&retry=${result}`);
}
