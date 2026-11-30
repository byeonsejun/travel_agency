import { describe, it, expect } from "vitest";
import { isIssuedPhotoPath } from "../photoPath";

// 리뷰 사진 경로가 발급한 슬롯과 정확히 같은지. 예전엔 "review-photos/<id>/" 로 시작하는지만 봐서
// "../" 로 다른 리뷰 사진·상품 대표 이미지를 내 리뷰 사진처럼 붙일 수 있었다
// (보안 감사 review-upload/submitReview/storagePath-prefix-only-unbound-pendingReviewId).
const ID = "3f2b8c1e-7a4d-4e9b-9c2f-1a2b3c4d5e6f";

describe("isIssuedPhotoPath", () => {
  it.each(["jpg", "png", "webp"])("발급 형식 review-photos/<id>/<order>.%s 는 통과", (ext) => {
    expect(isIssuedPhotoPath(`review-photos/${ID}/2.${ext}`, ID, 2)).toBe(true);
  });
  it.each([
    [`review-photos/${ID}/../victimreviewid00000000/0.jpg`, 0],
    [`review-photos/${ID}/../../product-hero/a.jpg`, 0],
    [`review-photos/${ID}/0.jpg/../../x.jpg`, 0],
    [`review-photos/${ID}/0.gif`, 0],
    [`review-photos/${ID}/sub/0.jpg`, 0],
    [`review-photos/other-${ID}/0.jpg`, 0],
    [`review-photos/${ID}/1.jpg`, 0], // 순서와 파일 번호가 다름
    [`review-photos/${ID}/0.jpg`, 0, "different-id"],
  ] as [string, number, string?][])("발급하지 않은 경로 %s 는 거절", (path, order, id) => {
    expect(isIssuedPhotoPath(path, id ?? ID, order)).toBe(false);
  });
});
