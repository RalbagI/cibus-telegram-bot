export const DEFAULT_DAILY_CAP = 10000; // ₪100, expressed in agorot.
export const MONTH_CHECK_FROM = '10:00';

// The warning assumes each remaining calendar day can use the whole daily cap.
// The upstream balance does not carry employer-specific expiration or cap metadata.
export function monthEndPlan(date, balance, dailyCap = DEFAULT_DAILY_CAP) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date ?? '');
  if (!match || !Number.isSafeInteger(balance) || balance < 0 ||
      !Number.isSafeInteger(dailyCap) || dailyCap <= 0) return;
  const [, y, m, d] = match.map(Number);
  if (y < 2000 || m < 1 || m > 12 || d < 1) return;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (d > lastDay) return;
  const daysLeft = lastDay - d + 1;
  const b = BigInt(balance), cap = BigInt(dailyCap);
  const daysNeeded = Number((b + cap - 1n) / cap);
  const usable = cap * BigInt(daysLeft);
  return {
    month: date.slice(0, 7),
    daysNeeded,
    daysLeft,
    due: balance > 0 && daysNeeded >= daysLeft,
    unspentAtCap: b > usable ? Number(b - usable) : 0
  };
}
