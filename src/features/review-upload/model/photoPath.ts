import { buildReviewPhotoPath, ALLOWED_REVIEW_PHOTO_MIMES } from "@/shared/lib/supabase/photoMime";

/**
 * 제출된 사진 경로가 서버가 발급한 슬롯 경로와 정확히 같은지.
 *
 * 발급 경로는 buildReviewPhotoPath(pendingReviewId, idx, mime) = "review-photos/<id>/<idx>.<ext>" 이고,
 * 클라이언트는 order 로 idx 를 그대로 보낸다. 접두어만 보면 "../" 로 다른 리뷰 사진이나 상품 이미지를
 * 가리킬 수 있었으므로, 허용 확장자 셋 중 하나와 문자열이 완전히 같을 때만 통과시킨다.
 * (pendingReviewId 는 리뷰 id 로 그대로 쓰여 PK 로 유일하므로, 남의 id 를 가져다 써도 리뷰 생성에서 막힌다.)
 */
export function isIssuedPhotoPath(path: string, pendingReviewId: string, order: number): boolean {
  return ALLOWED_REVIEW_PHOTO_MIMES.some(
    (mime) => buildReviewPhotoPath(pendingReviewId, order, mime) === path,
  );
}
