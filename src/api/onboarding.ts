import type { SiteRef } from './types';

/** The sites list with the onboarding stage the server adds for a person still
 *  onboarding. Its own file: the client and its types are at their size budget. */

/** Present only until something is live. Absent from an older server and for
 *  anyone outside the onboarding rollout. */
export interface OnboardingRef {
  stage: 'no_site' | 'drafting' | 'previewed';
}

export interface OnboardingApi {
  listSitesWithOnboarding(): Promise<{ sites: SiteRef[]; onboarding?: OnboardingRef }>;
}

export function onboardingApi(json: <T>(path: string, init?: RequestInit) => Promise<T>): OnboardingApi {
  return {
    listSitesWithOnboarding: () => json<{ sites: SiteRef[]; onboarding?: OnboardingRef }>('/api/v1/sites')
  };
}
