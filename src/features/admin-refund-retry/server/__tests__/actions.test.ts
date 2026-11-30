import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  requeueFailedRefundJob: vi.fn(),
  revalidatePath: vi.fn(),
  redirect: vi.fn((url: string) => { throw new Error(`REDIRECT:${url}`); }),
}));
vi.mock("@/features/auth/server", () => ({ auth: mocks.auth }));
vi.mock("@/entities/payment", () => ({ requeueFailedRefundJob: mocks.requeueFailedRefundJob }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));

import { retryRefundJobAction } from "../actions";

const JOB = "clrefundjob00000000000001";
const form = (jobId: string) => { const f = new FormData(); f.set("jobId", jobId); return f; };

beforeEach(() => vi.clearAllMocks());

describe("retryRefundJobAction", () => {
  it("ADMIN 이 아니면 재시도하지 않는다", async () => {
    mocks.auth.mockResolvedValue({ user: { id: "u1", role: "CUSTOMER" } });
    await expect(retryRefundJobAction(form(JOB))).rejects.toThrow("REDIRECT:/");
    expect(mocks.requeueFailedRefundJob).not.toHaveBeenCalled();
  });

  it("jobId 형식이 틀리면 재시도하지 않는다", async () => {
    mocks.auth.mockResolvedValue({ user: { id: "a1", role: "ADMIN" } });
    await expect(retryRefundJobAction(form("not-a-cuid"))).rejects.toThrow(/REDIRECT/);
    expect(mocks.requeueFailedRefundJob).not.toHaveBeenCalled();
  });

  it("ADMIN 이면 다시 대기시키고 결과를 목록 화면에 알려 준다", async () => {
    mocks.auth.mockResolvedValue({ user: { id: "a1", role: "ADMIN" } });
    mocks.requeueFailedRefundJob.mockResolvedValue("requeued");
    await expect(retryRefundJobAction(form(JOB))).rejects.toThrow(
      "REDIRECT:/admin/refund-jobs?status=FAILED&retry=requeued",
    );
    expect(mocks.requeueFailedRefundJob).toHaveBeenCalledWith(JOB);
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/refund-jobs");
  });
});
