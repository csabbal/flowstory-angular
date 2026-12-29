const reported = new Set<string>()

/**
 * Tells a problem of the package on the console, each one only once
 * @param {unknown} error
 */
export function reportProblem(error: unknown): void {
    const text = error instanceof Error ? error.message : String(error)
    if (reported.has(text)) return
    reported.add(text)
    console.warn(`[flowstory] ${text}`)
}

/**
 * Runs a step of the recording. If it fails, the problem goes to the console and the application goes on.
 * @param {Function} step
 * @returns the result of the step, or undefined when it failed
 */
export function safely<T>(step: () => T): T | undefined {
    try {
        return step()
    } catch (error) {
        reportProblem(error)
        return undefined
    }
}
