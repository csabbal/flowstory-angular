import { Call, callerOf, idOf, nextEvent, openingCall, runIn } from './context'
import { carriedBy, carry, hasPrivateFields, originalOf } from './carry'
import { getConfig, isEnabled } from './config'
import { describeError, describeValue } from './describe'
import { FlowScope, likelyScope } from './flows'
import { newId } from './ids'
import { write } from './log'
import { reportProblem, safely } from './safely'
import { ComponentType, FlowEntry, FlowLayer } from './types'

type AnyFunction = (...args: any[]) => any

/** How a call ended: with a value or with an error */
export type End = { value: unknown } | { error: unknown }

/** Whose method is called */
export interface Owner {
    component: string
    componentType: ComponentType
    layer?: FlowLayer
    capability?: string
    componentDescription?: string
    /** The place it belongs to; undefined for something shared, such as a service */
    scope?: FlowScope
}

/** What is called */
export interface NewCall extends Owner {
    method: string
    description?: string
    input?: unknown
    /** The flow is over when the call succeeds */
    endsFlow?: boolean
    /** More data for each entry of the call */
    data?: Partial<FlowEntry>
    /** False when the call only follows from something and does not begin a new flow */
    begins?: boolean
}

/** Follows a result that is neither a value nor a promise; undefined when it is not its kind of result */
type ResultWatcher = (result: any, call: Call, onEnd: (end: End) => void) => unknown

/** The error of a request has its address in it, and so what was typed into a search field */
const QUERY_VALUE = /([?&][^=?&#\s]+=)[^&#\s]*/g

let watchResult: ResultWatcher = () => undefined

/**
 * Adds a kind of result that ends later, such as an Observable
 * @param {Function} watcher
 */
export function useResults(watcher: ResultWatcher): void {
    watchResult = watcher
}

/**
 * Writes the start of a call
 * @param {NewCall} about
 * @param {Call | undefined} caller
 * @returns the call, and a function that writes its end
 */
export function startCall(about: NewCall, caller: Call | undefined): { call: Call, onEnd: (end: End) => void } {
    const { component, componentType, method, scope, layer, description, input, data, begins = true } = about
    const place = scope ?? likelyScope()
    const flow = caller?.flow ?? (begins ? place.current() : place.last())
    const isTyping = caller?.isTyping
    const call: Call = { flow, callId: newId(), event: caller?.event ?? nextEvent(), component, method, isTyping }
    const cause = caller ?? openingCall()
    const entry = {
        flowId: flow.id, callId: call.callId, callerId: cause ? idOf(cause) : null,
        component, componentType, layer, method,
        ...!caller && !scope && { assumed: true as const }, ...data
    }
    const startedAt = performance.now()
    checkCapability(about)
    write({
        ...entry,
        event: 'starts',
        input: input === undefined ? undefined : safely(() => describeValue(input, { hideText: isTyping })),
        description,
        capability: about.capability,
        componentDescription: about.componentDescription
    })
    let isOver = false
    const onEnd = (end: End) => {
        if (isOver) return
        isOver = true
        safely(() => {
            const durationMs = Math.round(performance.now() - startedAt)
            if ('error' in end) {
                const { name, message } = describeError(end.error)
                const error = { name, message: isTyping ? message.replace(QUERY_VALUE, '$1[Text]') : message }
                write({ ...entry, event: 'failed', durationMs, error })
                return
            }
            const output = safely(() => describeValue(end.value, { hideText: isTyping }))
            write({ ...entry, event: 'finished', durationMs, output })
            if (about.endsFlow && !flow.ended) flow.scope.end()
        })
    }
    return { call, onEnd }
}

function checkCapability({ capability, component }: Owner): void {
    const names = Object.keys(getConfig().capabilities)
    if (!capability || names.length === 0 || names.includes(capability)) return
    reportProblem(`${component} has the capability "${capability}", which is not in provideFlowStory`)
}

/**
 * Runs a function and records it as a call
 * @param {Function} describeCall is asked only when something is recorded
 * @param {Function} fn
 * @param {unknown} self the "this" of the function
 * @param {unknown[]} args
 * @returns the result of the function, unchanged
 */
export function trackCall(describeCall: (self: any) => NewCall, fn: AnyFunction, self: unknown, args: unknown[]): any {
    const original = originalOf(self)
    const recording = isEnabled() ? safely(() => {
        const input = args.length > 0 ? args : undefined
        return startCall({ input, ...describeCall(original) }, callerOf(carriedBy(self)))
    }) : undefined
    if (!recording) return fn.apply(original, args)

    const { call, onEnd } = recording
    const canCarry = typeof original === 'object' && original !== null && !hasPrivateFields(original.constructor)
    const target = canCarry ? carry(original, call) : original
    let result: any
    try {
        result = originalOf(runIn(call, () => fn.apply(target, args.map(originalOf))))
    } catch (error) {
        onEnd({ error })
        throw error
    }
    if (result instanceof Promise) {
        observePromise(result, onEnd)
        return result
    }
    const watched = safely(() => watchResult(result, call, onEnd))
    if (watched !== undefined) return watched
    onEnd({ value: result })
    return result
}

/**
 * Listening to a promise makes the browser believe that its error is handled. So this finds out whether anybody
 * else listens, and if not, the error is reported as unhandled, as it would be without the package.
 */
function observePromise(promise: Promise<unknown>, onEnd: (end: End) => void): void {
    let isHandled = () => true
    promise.then(value => onEnd({ value }), error => {
        onEnd({ error })
        setTimeout(() => { if (!isHandled()) void Promise.reject(error) })
    })
    isHandled = watchListeners(promise)
}

/** Everything that listens to a promise (await, then, catch, Promise.all) first reads its constructor */
function watchListeners(promise: Promise<unknown>): () => boolean {
    const { constructor } = promise
    let isRead = false
    try {
        Object.defineProperty(promise, 'constructor', {
            configurable: true,
            get: () => {
                isRead = true
                return constructor
            }
        })
    } catch {
        return () => true
    }
    return () => isRead
}

/**
 * Records every call of a plain function
 * @param {string} name component and function, such as 'prices.calculate'; without a dot, the application is
 * the component
 * @param {Function} fn
 * @returns a function of the same type
 */
export function traced<F extends AnyFunction>(name: string, fn: F): F {
    const dot = name.lastIndexOf('.')
    const method = name.slice(dot + 1)
    const about = (): NewCall => ({
        component: dot > 0 ? name.slice(0, dot) : getConfig().app, componentType: 'other', method
    })
    return function (this: unknown, ...args: unknown[]) {
        return trackCall(about, fn, this, args)
    } as F
}
