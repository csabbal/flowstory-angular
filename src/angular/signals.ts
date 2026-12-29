import { isSignal, untracked } from '@angular/core'
import type { WritableSignal } from '@angular/core'
import { getActiveConsumer } from '@angular/core/primitives/signals'
import { startCall } from '../core/calls'
import type { End } from '../core/calls'
import { callerOf, idOf, runIn } from '../core/context'
import type { Call } from '../core/context'
import { isEnabled } from '../core/config'
import { describeValue } from '../core/describe'
import { likelyScope } from '../core/flows'
import { write } from '../core/log'
import { safely } from '../core/safely'
import type { NewFlowEntry } from '../core/types'
import { aroundLoads, dependenciesOf, findInView, isResource, nodeOf, onSignalChange, valueOfNode } from './internals'
import type { ReactiveNode, ResourceLoad } from './internals'
import { componentAround, ownerOf, scopeOf, setScope } from './places'

interface Change {
    call: Call | undefined
    order: number
}

interface Watched {
    owner: WeakRef<object>
    name: string
    value: unknown
    /** The value of a linked signal also changes by itself, so the old one is not known */
    isLinked: boolean
}

const changes = new WeakMap<ReactiveNode, Change>()
const watched = new WeakMap<ReactiveNode, Watched>()
const resourceNames = new WeakMap<object, { owner: WeakRef<object>, name: string }>()
let order = 0

/** Whether a value is a signal that can be set */
export const isWritable = (value: unknown): value is WritableSignal<unknown> =>
    isSignal(value) && typeof (value as WritableSignal<unknown>).set === 'function'

/** The call that made the latest change of everything a computed, effect or resource depends on */
function causeOf(node: ReactiveNode | null | undefined): Call | undefined {
    if (!node) return undefined
    let newest: Change | undefined
    for (const dependency of dependenciesOf(node)) {
        const change = changes.get(dependency)
        if (change && change.order > (newest?.order ?? 0)) newest = change
    }
    return newest?.call
}

/** The cause of what a running computed or effect does */
export const causeOfRunning = (): Call | undefined => causeOf(getActiveConsumer())

/** Lets the entries of an object's signals and resources have the names of its fields */
export function nameFields(instance: object, withSignals: boolean): void {
    const owner = new WeakRef(instance)
    for (const [name, { value }] of Object.entries(Object.getOwnPropertyDescriptors(instance))) {
        if (value === null || (typeof value !== 'object' && typeof value !== 'function')) continue
        if (typeof value === 'object' && isResource(value)) resourceNames.set(value, { owner, name })
        const node = withSignals && isWritable(value) ? nodeOf(value) : undefined
        if (!node || watched.has(node)) continue
        const isLinked = (node as { kind?: string }).kind === 'linkedSignal'
        watched.set(node, { owner, name, value: valueOfNode(node), isLinked })
    }
}

function onChange(node: ReactiveNode): void {
    const call = callerOf()
    changes.set(node, { call, order: ++order })
    const signal = watched.get(node)
    const owner = signal?.owner.deref()
    if (!signal || !owner) return
    const before = signal.value
    signal.value = valueOfNode(node)
    const { component, componentType, layer, scope } = ownerOf(owner)
    // a change alone is no reason to start a flow
    const flow = call?.flow ?? scope?.last() ?? likelyScope().latest
    if (!flow) return
    const hideText = call?.isTyping
    write({
        event: 'changed', flowId: flow.id, callerId: call ? idOf(call) : null, component, componentType, layer,
        method: signal.name,
        input: signal.isLinked ? undefined : describeValue(before, { hideText }),
        output: describeValue(signal.value, { hideText }),
        ...!call && !scope && { assumed: true }
    } as NewFlowEntry)
}

/** Writes how a load ended. rxResource and httpResource give a signal with the value or the error in it. */
function endOf(result: any): End {
    const state = isSignal(result) ? untracked(result) as any : { value: result }
    return state?.error !== undefined ? { error: state.error } : { value: state?.value }
}

/** A component without decorators is not known, but Angular knows where its resource was created */
function nameByView(resource: object) {
    const found = findInView(resource)
    if (!found) return undefined
    const { owner, name, host } = found
    const around = componentAround(host ?? null)
    const scope = around && scopeOf(around)
    if (scope && !scopeOf(owner)) setScope(owner, scope)
    const known = { owner: new WeakRef(owner), name }
    resourceNames.set(resource, known)
    return known
}

function recordLoad({ resource, node, params, abortSignal, load }: ResourceLoad): unknown {
    const recording = isEnabled() ? safely(() => {
        const known = resourceNames.get(resource) ?? nameByView(resource)
        const owner = known?.owner.deref()
        const { component, capability } = owner ? ownerOf(owner) : { component: 'Resource', capability: undefined }
        const scope = owner && scopeOf(owner)
        const cause = causeOf(node)
        return startCall({
            component, componentType: 'resource', capability, scope,
            method: known?.name ?? 'load', input: params ?? undefined, begins: false
        }, cause)
    }) : undefined
    if (!recording) return load()
    const { call, onEnd } = recording
    abortSignal?.addEventListener('abort', () => onEnd({ value: '[Cancelled]' }), { once: true })
    const result = runIn(call, load)
    Promise.resolve(result).then(value => safely(() => onEnd(endOf(value))), error => onEnd({ error }))
    return result
}

/**
 * Follows signals and resources
 * @returns a function that stops it
 */
export function followSignals(): () => void {
    const stopChanges = onSignalChange(node => {
        if (isEnabled()) safely(() => untracked(() => onChange(node)))
    })
    const stopLoads = safely(() => aroundLoads(recordLoad))
    return () => {
        stopChanges()
        stopLoads?.()
    }
}
