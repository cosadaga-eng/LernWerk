import { ReviewQuality, SrsSchedule, SrsState, VocabCard } from "../types/vocab";
import { areVocabOpposites } from "./antonyms";

const VALID_SRS_STATES: ReadonlySet<SrsState> = new Set([
  "neu",
  "lernen",
  "wiederholen",
  "gemeistert",
]);

export function createInitialSrs(now = Date.now()): SrsSchedule {
  return {
    easeFactor: 2.5,
    interval: 0,
    repetitions: 0,
    lapses: 0,
    state: "neu",
    dueDate: now,
  };
}

/**
 * Ensures any persisted or imported SRS object has valid, finite fields.
 */
export function normalizeSrs(
  raw: Partial<SrsSchedule> | undefined | null,
  now = Date.now()
): SrsSchedule {
  if (!raw || typeof raw !== "object") {
    return createInitialSrs(now);
  }
  const rawEase = Number(raw.easeFactor);
  const easeFactor = Number.isFinite(rawEase)
    ? Math.max(1.3, Math.min(3.0, Number(rawEase.toFixed(2))))
    : 2.5;
  const rawReps = Number(raw.repetitions);
  const repetitions =
    Number.isFinite(rawReps) && rawReps >= 0 ? Math.floor(rawReps) : 0;
  const rawLapses = Number(raw.lapses);
  const lapses =
    Number.isFinite(rawLapses) && rawLapses >= 0 ? Math.floor(rawLapses) : 0;
  const rawInterval = Number(raw.interval);
  const interval =
    Number.isFinite(rawInterval) && rawInterval >= 0
      ? Math.floor(rawInterval)
      : 0;
  const state: SrsState =
    raw.state && VALID_SRS_STATES.has(raw.state)
      ? raw.state
      : repetitions >= 3
        ? "gemeistert"
        : repetitions >= 2
          ? "wiederholen"
          : repetitions >= 1
            ? "lernen"
            : "neu";
  const rawDue = Number(raw.dueDate);
  const dueDate = Number.isFinite(rawDue) && rawDue > 0 ? rawDue : now;
  const rawLastReviewed = Number(raw.lastReviewedAt);
  const lastReviewedAt =
    Number.isFinite(rawLastReviewed) && rawLastReviewed > 0
      ? rawLastReviewed
      : undefined;

  return {
    easeFactor,
    interval,
    repetitions,
    lapses,
    state,
    dueDate,
    lastReviewedAt,
  };
}

/**
 * Mastery-based algorithmic card progression:
 *  - quality === 1 ("Nochmal lernen"): resets streak, increments lapses, marks state "lernen".
 *  - quality >= 3 ("Gewusst" / "Mit Hinweis"): increments repetitions and advances state
 *    ("lernen" -> "wiederholen" -> "gemeistert").
 */
export function scheduleCard(
  current: SrsSchedule | undefined,
  quality: ReviewQuality,
  now = Date.now()
): SrsSchedule {
  const safe = normalizeSrs(current, now);
  let easeFactor = safe.easeFactor;
  let repetitions = safe.repetitions;
  let lapses = safe.lapses;
  let state: SrsState = safe.state;

  if (quality === 1) {
    repetitions = 0;
    lapses += 1;
    easeFactor = Math.max(1.3, Number((easeFactor - 0.2).toFixed(2)));
    state = "lernen";
    return {
      easeFactor,
      interval: 0,
      repetitions,
      lapses,
      state,
      dueDate: now,
      lastReviewedAt: now,
    };
  }

  const qDelta = 5 - quality;
  easeFactor = easeFactor + (0.1 - qDelta * (0.08 + qDelta * 0.02));
  easeFactor = Math.max(1.3, Math.min(3.0, Number(easeFactor.toFixed(2))));

  repetitions += 1;

  if (repetitions >= 3 && quality >= 4) {
    state = "gemeistert";
  } else if (repetitions >= 2) {
    state = "wiederholen";
  } else {
    state = "lernen";
  }

  return {
    easeFactor,
    interval: 0,
    repetitions,
    lapses,
    state,
    dueDate: now,
    lastReviewedAt: now,
  };
}

/**
 * Orders study cards by learning priority (previously wrong & in-learning first,
 * mastered cards last) without any time-based or due-date gating.
 */
export function sortStudyQueue(cards: VocabCard[]): VocabCard[] {
  const rankState = (state: SrsState): number => {
    switch (state) {
      case "lernen":
        return 0;
      case "neu":
        return 1;
      case "wiederholen":
        return 2;
      case "gemeistert":
        return 3;
      default:
        return 1;
    }
  };

  return [...cards].sort((a, b) => {
    const aWrong = a.lastWrong ? 0 : 1;
    const bWrong = b.lastWrong ? 0 : 1;
    if (aWrong !== bWrong) return aWrong - bWrong;

    const aSrs = normalizeSrs(a.srs);
    const bSrs = normalizeSrs(b.srs);

    const aRank = rankState(aSrs.state);
    const bRank = rankState(bSrs.state);
    if (aRank !== bRank) return aRank - bRank;

    if (aSrs.repetitions !== bSrs.repetitions) {
      return aSrs.repetitions - bSrs.repetitions;
    }
    if (aSrs.lapses !== bSrs.lapses) {
      return bSrs.lapses - aSrs.lapses;
    }
    return aSrs.easeFactor - bSrs.easeFactor;
  });
}

export function getStateLabel(state: SrsState): string {
  switch (state) {
    case "neu":
      return "Neu";
    case "lernen":
      return "Im Aufbau";
    case "wiederholen":
      return "Wiederholung";
    case "gemeistert":
      return "Gemeistert";
    default:
      return "Neu";
  }
}

export function shuffleArray<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Shuffles card IDs strictly within each package so packages never mix together.
 */
export function shuffleIdsWithinPackages(
  cardIds: string[],
  cardMap: Map<string, VocabCard>,
  shouldShufflePackage?: (packageId: number) => boolean
): string[] {
  const packageOrder: number[] = [];
  const buckets = new Map<number, string[]>();

  for (const id of cardIds) {
    const card = cardMap.get(id);
    const pkgId = card ? card.packageId : -1;
    let bucket = buckets.get(pkgId);
    if (!bucket) {
      bucket = [];
      buckets.set(pkgId, bucket);
      packageOrder.push(pkgId);
    }
    bucket.push(id);
  }

  const result: string[] = [];
  for (const pkgId of packageOrder) {
    const bucket = buckets.get(pkgId)!;
    const doShuffle = shouldShufflePackage ? shouldShufflePackage(pkgId) : true;
    result.push(...(doShuffle && bucket.length > 1 ? shuffleArray(bucket) : bucket));
  }
  return result;
}

function normalizeCardSide(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function areMirrorOrSameCards(a: VocabCard, b: VocabCard): boolean {
  if (a.id === b.id) return true;
  if (a.pairId && b.pairId && a.pairId === b.pairId) return true;
  const aTerm = normalizeCardSide(a.term);
  const aTrans = normalizeCardSide(a.translation);
  const bTerm = normalizeCardSide(b.term);
  const bTrans = normalizeCardSide(b.translation);
  if (!aTerm || !aTrans || !bTerm || !bTrans) return false;
  if (aTerm === bTerm || aTrans === bTrans) return true;
  return aTerm === bTrans && aTrans === bTerm;
}

/**
 * Reorders a study queue minimally so same-vocab, mirror bidirectional pairs,
 * and opposite/antonym cards never appear directly adjacent to one another.
 */
export function separateAdjacentOpposites(
  cardIds: string[],
  cardMap: Map<string, VocabCard>
): string[] {
  if (cardIds.length <= 2) return cardIds;
  const remaining = [...cardIds];
  const ordered: string[] = [];

  const hasConflict = (a?: VocabCard, b?: VocabCard): boolean => {
    if (!a || !b) return false;
    return areVocabOpposites(a, b) || areMirrorOrSameCards(a, b);
  };

  while (remaining.length > 0) {
    const prev =
      ordered.length > 0 ? cardMap.get(ordered[ordered.length - 1]) : undefined;
    if (!prev) {
      ordered.push(remaining.shift()!);
      continue;
    }

    let bestSafeIdx = -1;
    let bestPriority = -1;

    for (let i = 0; i < remaining.length; i++) {
      const cand = cardMap.get(remaining[i]);
      if (hasConflict(prev, cand)) continue;

      let siblingCount = 0;
      if (cand) {
        for (let j = 0; j < remaining.length; j++) {
          if (i === j) continue;
          if (hasConflict(cand, cardMap.get(remaining[j]))) {
            siblingCount++;
          }
        }
      }

      if (siblingCount > bestPriority) {
        bestPriority = siblingCount;
        bestSafeIdx = i;
      }
    }

    if (bestSafeIdx !== -1) {
      ordered.push(remaining.splice(bestSafeIdx, 1)[0]);
      continue;
    }

    const forcedId = remaining.shift()!;
    const forcedCard = cardMap.get(forcedId);
    let inserted = false;
    for (let pos = 0; pos < ordered.length; pos++) {
      const left = pos > 0 ? cardMap.get(ordered[pos - 1]) : undefined;
      const right = cardMap.get(ordered[pos]);
      if (!hasConflict(left, forcedCard) && !hasConflict(forcedCard, right)) {
        ordered.splice(pos, 0, forcedId);
        inserted = true;
        break;
      }
    }
    if (!inserted) {
      ordered.push(forcedId);
    }
  }

  return ordered;
}

/**
 * Appends a wrongly answered card to the end of the active study queue
 * so all remaining cards come first and missed cards are repeated at the end.
 */
export function insertRetryInQueue(
  queue: string[],
  _currentIndex: number,
  cardId: string,
  _cardMap: Map<string, VocabCard>
): string[] {
  const next = [...queue];
  next.push(cardId);
  return next;
}
