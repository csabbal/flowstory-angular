import { trackCall } from '../core/calls'
import { markLogged } from '../core/carry'
import { reportProblem, safely } from '../core/safely'
import { followInstances, startFlowWith } from './instances'
import { describeClass, ownerOf } from './places'
import type { ClassOptions } from './places'

type AnyClass = abstract new (...args: any[]) => unknown

/** Angular calls these itself, so without a cause they belong to the flow that is there and do not begin one */
const LIFECYCLE = /^ng[A-Z]/

/**
 * Marks the component where a use case starts. The flow ends when the component closes, or when a method with
 * endsFlow succeeds; what the user does after that is the next flow.
 * @param {string} name what the user wants, such as 'place an order'
 * @param {ClassOptions} options
 */
export function flow(name: string, options: ClassOptions = {}): (type: AnyClass) => void {
    return type => {
        safely(() => {
            describeClass(type, options)
            if (!startFlowWith(type, name)) {
                reportProblem(`@flow('${name}') has no effect on ${type.name}, because it is not a compiled component`)
            }
            followInstances(type)
        })
    }
}

/**
 * Describes a class that does not start a flow, and records its life and its signals
 * @param {ClassOptions} options
 */
export function loggedClass(options: ClassOptions = {}): (type: AnyClass) => void {
    return type => {
        safely(() => {
            describeClass(type, options)
            followInstances(type)
        })
    }
}

/** Options of loggedMethod */
export interface MethodOptions {
    /** The use case is done when the method succeeds */
    endsFlow?: boolean
}

/**
 * Records every call of a method with input, output, error and duration. Result and errors stay the same.
 * @param {string | undefined} description what the method does
 * @param {MethodOptions} options
 */
export function loggedMethod(description?: string, { endsFlow = false }: MethodOptions = {}) {
    return (target: object, key: string | symbol, descriptor?: PropertyDescriptor): void => {
        const original = descriptor?.value
        const method = String(key)
        if (!descriptor || typeof original !== 'function') {
            reportProblem(`@loggedMethod has no effect on "${method}", because it is not a method`)
            return
        }
        const type = typeof target === 'function' ? target : target.constructor
        markLogged(target)
        followInstances(type)
        const describeCall = (self: unknown) =>
            ({ ...ownerOf(self), method, description, endsFlow, begins: !LIFECYCLE.test(method) })
        descriptor.value = function (this: unknown, ...args: unknown[]) {
            return trackCall(describeCall, original, this, args)
        }
    }
}
