import type { OnboardingRef } from '../platform';

/**
 * The paragraph `list_sites` adds while the server reports an onboarding stage.
 * One next step per stage, and
 * always the pointer to the guide topic that carries the whole script, so the
 * server's own instructions stay short.
 *
 * A stage this connector does not know (a newer server) still gets the
 * pointer, never an error.
 */
const NEXT: Record<OnboardingRef['stage'], string> = {
  no_site:
    'They have no website yet, and you must not create one for them. Send them to ' +
    'https://app.pepita.dev/sites/new/connect to create it, then call list_sites again.',
  drafting:
    'Sketch one page from what they said, with placeholders for anything they did not give, then send a ' +
    'preview link (create_preview) and ask at most three questions.',
  previewed: 'They have seen a preview. Keep iterating with update_preview, and publish only when they say yes.'
};

export function onboardingNote(onboarding: OnboardingRef | undefined): string {
  if (!onboarding) return '';
  const next = NEXT[onboarding.stage] ?? '';
  return (
    `\n\nonboarding: this founder is new to pepita (stage: ${onboarding.stage}). ` +
    (next ? `${next} ` : '') +
    "Read get_building_guide('onboarding') first."
  );
}
