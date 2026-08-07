// Per-game difficulty state, held in module scope for the life of the page.
//
// A PAGE LOAD IS A SESSION. Nothing is persisted anywhere — no localStorage,
// no profiles, no accounts. That is a product decision, not an oversight: the
// tablet is shared between two children three years apart, so remembering "the
// level" across launches would mean remembering the wrong child's level about
// half the time.
//
// Within a session, re-entering a game does resume, because a child who leaves
// Balloon Pop to look at Fireworks and comes back should not have to climb
// again from zero.

import { createDifficulty, nullDifficulty } from './difficulty.js';

const sessions = new Map(); // gameId -> { diff, snapshot }

/**
 * @param {string} gameId
 * @param {object|null} config the game's `difficulty` block, or null to opt out
 */
export function difficultyFor(gameId, config) {
  if (!config) return nullDifficulty();

  const existing = sessions.get(gameId);
  const diff = createDifficulty(config);

  if (existing) {
    const { level, lastOutcomes } = existing.snapshot;
    // Resume one rung below where they left off. The child has been away, the
    // game has been re-explained by its own opening beat, and an easy first
    // round on return costs nothing.
    //
    // Unless they were struggling when they left — then start at the floor,
    // because "where they left off" was already too hard for them.
    const wasStruggling =
      lastOutcomes.length >= 3 && lastOutcomes.every((o) => o === 'struggle');
    diff.restore(wasStruggling ? 0 : Math.max(0, level - 1));
  }

  sessions.set(gameId, { diff, snapshot: diff.snapshot() });
  return diff;
}

/** Called when a game is torn down, so the next entry can resume. */
export function rememberDifficulty(gameId) {
  const entry = sessions.get(gameId);
  if (entry) entry.snapshot = entry.diff.snapshot();
}

/** Parent-menu reset, and the leak tests. */
export function clearDifficulty() {
  sessions.clear();
}

/** ?debug=1 overlay. */
export function difficultySnapshot() {
  return [...sessions.entries()].map(([id, e]) => ({ id, ...e.diff.snapshot() }));
}
