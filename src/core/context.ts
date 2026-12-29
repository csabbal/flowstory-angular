import { Flow } from './flows'

/** A call, click or load that is running, or that caused something that runs later */
export interface Call {
    readonly flow: Flow
    readonly callId: string
    /** Changes with every user event; all calls caused by one event have the same number */
    readonly event: number
    readonly component: string
    readonly method: string
    /** The user is typing, so texts are not recorded */
    readonly isTyping?: boolean
}

let current: Call | undefined
let events = 0
let runningEvent = 0
let findCause: () => Call | undefined = () => undefined

/** The number of the next user event */
export const nextEvent = (): number => ++events

/**
 * Runs a function with a call as the current one. It is only known until the function returns, so not after
 * an await in it.
 * @returns the result of the function
 */
export function runIn<T>(call: Call | undefined, fn: () => T): T {
    const before = current
    current = call
    try {
        return fn()
    } finally {
        current = before
    }
}

/** Runs the handler of a user event */
export function runInEvent<T>(call: Call, fn: () => T): T {
    const before = runningEvent
    runningEvent = call.event
    try {
        return runIn(call, fn)
    } finally {
        runningEvent = before
    }
}

/**
 * Lets the framework tell the cause when no call is running, such as the change of a signal
 * @param {Function} find
 */
export function useCauses(find: () => Call | undefined): void {
    findCause = find
}

/**
 * The call that causes what happens now
 * @param {Call | undefined} carried the one that "this" knows
 */
export function callerOf(carried?: Call): Call | undefined {
    // an old call that is still held by a subscription never wins over a new user event
    if (carried && runningEvent && current?.event === runningEvent && carried.event !== runningEvent) return current
    return carried ?? current ?? findCause()
}
