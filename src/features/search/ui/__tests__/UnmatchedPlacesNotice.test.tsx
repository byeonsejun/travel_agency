import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { UnmatchedPlacesNotice } from "../UnmatchedPlacesNotice";

describe("UnmatchedPlacesNotice", () => {
  it("없는 여행지 이름을 넣어 '아직 없다'고 알리고, 아래 결과는 대안이라고 말한다", () => {
    const html = renderToStaticMarkup(<UnmatchedPlacesNotice places={["남극"]} />);
    expect(html).toContain("‘남극’ 여행 상품은 아직 없어요");
    expect(html).toContain("대신 이런 여행은 어떠세요?");
    expect(html).toContain('role="status"');
  });

  it("여러 곳이면 쉼표로 이어 쓴다", () => {
    const html = renderToStaticMarkup(<UnmatchedPlacesNotice places={["하와이", "제주도"]} />);
    expect(html).toContain("‘하와이’, ‘제주도’ 여행 상품은 아직 없어요");
  });

  it("없으면 아무것도 그리지 않는다", () => {
    expect(renderToStaticMarkup(<UnmatchedPlacesNotice places={[]} />)).toBe("");
  });
});
