/**
 * Waits for something, but not forever
 * @param {Promise} work goes on after the time is over, but nobody waits for it any more
 * @param {number} ms
 * @param {string} problem the message of the error when the time is over
 */
export function within<T>(work: Promise<T>, ms: number, problem: string): Promise<T> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(problem)), ms)
        work.then(resolve, reject).finally(() => clearTimeout(timer))
    })
}
