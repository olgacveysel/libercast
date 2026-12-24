import { powerSaveBlocker } from 'electron'
import { createLogger, errorMessage } from './logger'

const log = createLogger('awake')

/**
 * Keeps the computer from going to sleep while there is work to finish.
 *
 * A recording has nothing on screen and nobody at the keyboard, which is
 * exactly what an operating system takes for a machine nobody is using. It
 * went to sleep, the connection dropped, and the recording ended there. The
 * display may still turn off: only the machine has to stay up.
 *
 * It holds off sleep from being idle. Closing a laptop's lid, or choosing
 * Sleep, is a person's decision and still wins.
 */
class Awake {
  private readonly reasons = new Map<number, string>()
  private counter = 0
  private blocker: number | null = null

  /** Registers a reason to stay up, and hands back the function that ends it. */
  hold(reason: string): () => void {
    const id = (this.counter += 1)
    this.reasons.set(id, reason)
    this.update()
    return () => {
      if (this.reasons.delete(id)) this.update()
    }
  }

  /** What is keeping the machine up, for the log and for tests. */
  why(): string[] {
    return [...this.reasons.values()]
  }

  private update(): void {
    const wanted = this.reasons.size > 0
    if (wanted === (this.blocker !== null)) return
    try {
      if (wanted) {
        this.blocker = powerSaveBlocker.start('prevent-app-suspension')
        log.info(`keeping the computer awake: ${this.why().join(', ')}`)
      } else if (this.blocker !== null) {
        powerSaveBlocker.stop(this.blocker)
        this.blocker = null
        log.info('nothing left to stay awake for')
      }
    } catch (error) {
      // Not being able to is no reason to fail the recording it was for.
      log.warn('could not change whether the computer may sleep', errorMessage(error))
    }
  }
}

export const awake = new Awake()
