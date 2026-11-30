export interface CsvColumn<T> {
  header: string;
  value: (row: T) => string | number | null | undefined;
}

// 스프레드시트가 수식으로 해석하는 첫 글자. 관리자 CSV 에는 고객이 쓴 취소 사유·이름이 들어가므로
// 그대로 두면 엑셀·시트가 =HYPERLINK(...) 같은 수식을 실행한다(OWASP CSV Injection).
const FORMULA_TRIGGER = /^[=+\-@\t\r]/;

function escapeCell(
  raw: string | number | null | undefined
): string {
  if (raw == null) return "";
  // 숫자는 그대로 둔다 — 음수 금액이 글자로 바뀌면 열 합계가 깨진다.
  let s = String(raw);
  if (typeof raw === "string" && FORMULA_TRIGGER.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv<T>(
  rows: readonly T[],
  columns: readonly CsvColumn<T>[]
): string {
  const header = columns.map((c) => escapeCell(c.header)).join(",");
  const body = rows.map((row) =>
    columns.map((c) => escapeCell(c.value(row))).join(",")
  );
  return [header, ...body].join("\r\n");
}
