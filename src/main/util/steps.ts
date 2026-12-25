/**
 * Long work in the main process, done a little at a time.
 *
 * The main process also carries the picture: every byte of a playing stream
 * passes through it on the way from ffmpeg to the player. Storing a large
 * playlist in one go stopped all of that for over four seconds.
 *
 * So such work is written as a generator that yields between short pieces, and
 * the caller decides what happens there. A thread of its own was the other
 * way, but two writers on one database wait for each other, and the one kept
 * waiting would have been this one.
 */
export type Steps<T> = Generator<void, T, void>

/** How long to work before letting everything else have a turn. */
const BUDGET_MS = 12

/** Runs to the end without a pause. For small jobs, and for tests. */
export function runNow<T>(steps: Steps<T>): T {
  for (;;) {
    const step = steps.next()
    if (step.done) return step.value
  }
}

/** Runs to the end, pausing whenever the budget is used up. */
export async function runInSteps<T>(steps: Steps<T>): Promise<T> {
  let since = performance.now()
  for (;;) {
    const step = steps.next()
    if (step.done) return step.value
    if (performance.now() - since < BUDGET_MS) continue
    await new Promise<void>((resolve) => setImmediate(resolve))
    since = performance.now()
  }
}
