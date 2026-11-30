/** 지금 한국 날짜를 "YYYY-MM-DD" 로. */
export function todayKst(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(now);
}

/**
 * 날짜 전용 값(@db.Date — UTC 자정으로 저장)이 오늘(KST)보다 이전인지.
 * 출발일 판단에 쓴다: 출발 당일은 false, 다음 날부터 true.
 */
export function isPastDateKst(date: Date, now: Date = new Date()): boolean {
  return date.toISOString().slice(0, 10) < todayKst(now);
}
