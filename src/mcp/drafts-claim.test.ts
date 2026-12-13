import { describe, expect, it } from 'vitest';
import { registerTools } from './tools';

// ---------------------------------------------------------------------------
// NO MODEL-FACING STRING MAY STILL SAY CONTENT GOES LIVE ON WRITE.
//
// Content items are created as drafts. A guard that pins one exact SENTENCE lets
// the same false claim survive in different words, so this pins the CLAIM in
// each of its spellings.
//
// And it sweeps EVERY model-facing string rather than the prompt alone — a TOOL
// DESCRIPTION is the copy that decides what the model does with the result. A prompt that
// contradicts itself is worse than a merely stale one: the model picks one.
// ---------------------------------------------------------------------------
const LIVE_ON_WRITE = [
  /live on the site immediately/i,
  /no publish step/i,
  /LIVE THE MOMENT THEY ARE SAVED/,
  /on the published site immediately/i,
  /live the moment (it|they) (is|are) (written|saved)/i
];

/** Every registered tool's description, collected the way tools.test.ts does. */
function toolDescriptions(): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const server = {
    registerTool(name: string, config: { description?: string }) {
      out.push([name, config.description ?? '']);
    }
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  registerTools(server as any, {} as any);
  return out;
}

describe('content is drafts-on-write, everywhere a remote model can read', () => {

  // Collected rather than asserted one at a time — these survive in groups, and
  // a guard that stops at the first hides the rest.
  it('no tool description still claims a record goes live on write', () => {
    const found: string[] = [];
    for (const [name, d] of toolDescriptions()) {
      for (const re of LIVE_ON_WRITE) if (re.test(d)) found.push(`${name} — ${re}`);
    }
    expect(found).toEqual([]);
  });


});
