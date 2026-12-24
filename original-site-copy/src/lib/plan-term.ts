// A plan is sold on two terms: monthly and annual. The plan row is the same row
// in both cases; only the term differs. Anything that decides "is this the plan
// the merchant already has" has to look at both, or the annual version of his
// monthly plan looks like the plan he is already on.
export type BillingTerm = "monthly" | "annual";

/** Every stored value lands on one of the two terms; old rows have no term yet. */
export function asBillingTerm(term: unknown): BillingTerm {
  return term === "annual" ? "annual" : "monthly";
}

/**
 * True only when the card is the merchant's plan on the term he is paying for.
 * Comparing the plan id alone marked the annual card as "باقتك الحالية" for a
 * merchant on the monthly term, and a current card is not selectable, so the
 * merchant on the monthly plan could not move to the yearly one.
 */
export function isCurrentPlanCard(
  planId: string | null | undefined,
  currentPlanId: string | null | undefined,
  shownTerm: BillingTerm,
  currentTerm: unknown,
): boolean {
  if (!planId || !currentPlanId) return false;
  return planId === currentPlanId && asBillingTerm(currentTerm) === shownTerm;
}
