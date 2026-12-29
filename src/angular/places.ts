import { InjectionToken } from '@angular/core'
import type { Owner } from '../core/calls'
import { FlowScope, page } from '../core/flows'
import type { FlowLayer } from '../core/types'
import { typeOfClass } from './internals'

/** What @flow and @loggedClass say about a class */
export interface ClassOptions {
    /** Default: the name of the class, which production builds shorten */
    name?: string
    capability?: string
    layer?: FlowLayer
    description?: string
    /** false: the changes of its signals are not recorded */
    signals?: boolean
    /** false: the texts of its buttons are not recorded */
    labels?: boolean
}

/** The place where a component is, found by Angular from the closest marked component */
export const FLOW_SCOPE = new InjectionToken<FlowScope>('flowstory scope', {
    providedIn: 'root', factory: () => page
})

const described = new WeakMap<object, ClassOptions>()
const scopes = new WeakMap<object, FlowScope>()
let creatingIn: FlowScope | undefined

/** Remembers what a decorator said about a class */
export function describeClass(type: object, options: ClassOptions): void {
    described.set(type, options)
}

/** What a decorator said about the class of an object */
export const optionsOf = (instance: object): ClassOptions | undefined => described.get(instance.constructor)

/** Whether the class has @flow or @loggedClass */
export const isDescribed = (instance: object): boolean => described.has(instance.constructor)

/** Remembers in which place an object was created */
export function setScope(instance: object, scope: FlowScope): void {
    scopes.set(instance, scope)
}

/** The place of an object; undefined for something shared, such as a service of the whole application */
export const scopeOf = (instance: object): FlowScope | undefined => scopes.get(instance)

/** Runs the creation of an object, so that calls in its constructor know the place too */
export function createIn<T>(scope: FlowScope | undefined, create: () => T): T {
    const before = creatingIn
    creatingIn = scope
    try {
        return create()
    } finally {
        creatingIn = before
    }
}

/** Build tools put an underscore before the name of a class that uses itself */
const classNameOf = (type: any): string => String(type?.name ?? '').replace(/^_/, '') || 'Unknown'

/** The name of the class of an object, without what a decorator says */
export const nameOf = (instance: object): string => classNameOf(instance.constructor)

/** Name, type and place of an object, for its entries */
export function ownerOf(instance: any): Owner {
    // the "this" of a static method is the class itself
    const type = typeof instance === 'function' ? instance : instance?.constructor
    const { name, capability, layer, description } = (type && described.get(type)) ?? {}
    return {
        component: name ?? classNameOf(type),
        componentType: typeOfClass(type),
        capability,
        layer,
        componentDescription: description,
        scope: (typeof instance === 'object' && instance ? scopeOf(instance) : undefined) ?? creatingIn
    }
}

const components = new WeakMap<Element, object>()

/** Remembers the component of an element */
export function setHost(element: Element, component: object): void {
    components.set(element, component)
}

/** The closest component around an element that the package knows */
export function componentAround(element: Element | null): object | undefined {
    for (let next = element; next; next = parentOf(next)) {
        const component = components.get(next)
        if (component) return component
    }
    return undefined
}

/** Also goes out of a shadow DOM */
function parentOf(element: Element): Element | null {
    const root = element.parentElement ? undefined : element.getRootNode()
    return element.parentElement ?? (root instanceof ShadowRoot ? root.host : null)
}
