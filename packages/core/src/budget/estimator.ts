/**
 * Token estimation for the context budget. Dependency-free on purpose: ACC ships no tokenizer.
 *
 * The heuristic splits text into runs and counts each run the way BPE tokenizers roughly do:
 * - an ASCII word costs `ceil(length / 4)` tokens (a common English average of 4 characters per token),
 * - a digit run costs `ceil(length / 3)`,
 * - every punctuation mark or symbol costs 1,
 * - every non-ASCII character costs 1 (accented letters and CJK split into more pieces than ASCII words),
 * - whitespace is free.
 *
 * Error margin: about +-25% on English prose and source code against cl100k-style tokenizers. It tends to
 * over-count prose with long words and under-count dense non-Latin text. It has not been measured against a
 * real tokenizer in this repo; treat the numbers as an order of magnitude for comparing items, not as a bill.
 * A real tokenizer can be plugged in through `TokenEstimator`.
 */
export interface TokenEstimator {
  /** Stable id, stored with cached results so a change of estimator invalidates them. */
  id: string;
  estimate(text: string): number;
}

const RUN = /[A-Za-z]+|\d+|\s+|[\s\S]/gu;

export const heuristicEstimator: TokenEstimator = {
  id: 'heuristic-v1',
  estimate(text: string): number {
    if (!text) return 0;
    let tokens = 0;
    for (const match of text.matchAll(RUN)) {
      const run = match[0];
      const first = run.charCodeAt(0);
      if (/^\s/u.test(run)) continue;
      if (first >= 48 && first <= 57) tokens += Math.ceil(run.length / 3);
      else if ((first >= 65 && first <= 90) || (first >= 97 && first <= 122)) tokens += Math.ceil(run.length / 4);
      else tokens += 1;
    }
    return tokens;
  },
};

/** The estimator in use: the one given, else the built-in heuristic. */
export function withEstimator(estimator?: TokenEstimator): TokenEstimator {
  return estimator ?? heuristicEstimator;
}
