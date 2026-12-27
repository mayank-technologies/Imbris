import { UserProfile } from "../types";
import { safeStorage } from "./storage";

/**
 * Checks whether a user has active Premium access.
 * IMPORTANT: Waitlist registration (`nexa_premium_waitlist_joined`) is intentionally
 * kept separate and does NOT unlock Premium access.
 */
export function isPremiumUser(user?: UserProfile | null): boolean {
  if (!user || user.isGuest) {
    return false;
  }
  if (user.isPremium || user.plan?.toLowerCase() === "premium") {
    return true;
  }
  return (
    safeStorage.getItem("nexa_is_premium") === "true" ||
    safeStorage.getItem("nexa_user_plan") === "premium"
  );
}

export function setPremiumStatus(isPremium: boolean) {
  if (isPremium) {
    safeStorage.setItem("nexa_is_premium", "true");
    safeStorage.setItem("nexa_user_plan", "premium");
  } else {
    safeStorage.removeItem("nexa_is_premium");
    safeStorage.removeItem("nexa_user_plan");
  }
}
