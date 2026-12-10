/** Bounded, explicitly selected host execution profiles. The existing token admission cap is unchanged.
 * A provider call already admitted may exceed the reported token cap; this is not a hard billing guarantee.
 */
export const CONTINUATION_PROFILES = ['quick', 'standard', 'deep', 'extended'] as const;
export type ContinuationProfile = (typeof CONTINUATION_PROFILES)[number];

export function isContinuationProfile(value: unknown): value is ContinuationProfile {
  return CONTINUATION_PROFILES.some(profile => profile === value);
}

const PROFILES: Record<ContinuationProfile, { maxRounds: number; minutes: number }> = {
  quick: { maxRounds: 1, minutes: 2 },
  standard: { maxRounds: 3, minutes: 10 },
  deep: { maxRounds: 8, minutes: 30 },
  extended: { maxRounds: 12, minutes: 60 },
};

export function continuationBudget(profile: ContinuationProfile = 'standard') {
  if (!isContinuationProfile(profile)) throw new Error('INVALID_INPUT');
  const chosen = PROFILES[profile];
  return { maxRounds: chosen.maxRounds, maxTokens: 50000, maxMs: chosen.minutes * 60 * 1000 };
}
