// Money helpers: all arithmetic is done in integer minor units (halalas) to avoid float drift.
export const toMinor = (amount: number): number => {
  if (!Number.isFinite(amount)) return 0;
  // toPrecision(15) strips binary noise such as 1.005*100 = 100.49999999999999
  const scaled = Number((Math.abs(amount) * 100).toPrecision(15));
  return Math.sign(amount) * Math.round(scaled);
};

export const fromMinor = (minor: number): number => Math.round(minor) / 100;

/** Round a currency amount to 2 decimals (half away from zero). */
export const round2 = (amount: number): number => fromMinor(toMinor(amount));

export const sumMinor = (values: number[]): number => values.reduce((s, v) => s + toMinor(v), 0);

/** Rate (e.g. 0.15) -> basis points (1500). */
export const toBp = (rate: number): number => Math.round(rate * 10000);

/** minor * bp / 10000 rounded half away from zero (integer math only). */
export const mulBp = (minor: number, bp: number): number => {
  const v = Math.abs(minor) * bp;
  const q = Math.floor(v / 10000);
  const r = v - q * 10000;
  return Math.sign(minor) * (r * 2 >= 10000 ? q + 1 : q);
};
