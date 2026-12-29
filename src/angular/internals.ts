// The only file that uses parts of Angular that are not public. Everything here checks that the part exists and
// has the expected form; if not, there is one warning and the application runs as without the package.
import { isSignal, resource, ɵɵProvidersFeature } from '@angular/core'
import type { Provider } from '@angular/core'
import { SIGNAL, setPostSignalSetFn } from '@angular/core/primitives/signals'
import { reportProblem, safely } from '../core/safely'
import type { ComponentType } from '../core/types'

/** A signal, computed or effect inside Angular */
export type ReactiveNode = object

/** What a resource gives to its loader */
interface LoaderRequest {
    params: unknown
    abortSignal?: AbortSignal
}

type Loader = (request: LoaderRequest) => unknown

/** A load that is about to start */
export interface ResourceLoad {
    resource: object
    /** What the load depends on */
    node: ReactiveNode | undefined
    params: unknown
    abortSignal?: AbortSignal
    load: () => unknown
}

const compiled = new WeakSet<object>()

/** The definition that the Angular compiler wrote; undefined in tests, where Angular compiles later */
function definitionOf(type: any, key: string): any {
    const property = Object.getOwnPropertyDescriptor(type, key)
    return property && (compiled.has(type) || !property.get) ? type[key] : undefined
}

/**
 * Changes a definition of a class, and also each later one: during development, Angular replaces them when a
 * template is saved
 */
function changeDefinition(type: any, key: string, change: (definition: any) => any): void {
    let current = change(definitionOf(type, key))
    compiled.add(type)
    Object.defineProperty(type, key, {
        configurable: true,
        enumerable: true,
        get: () => current,
        set(this: object, value: unknown) {
            if (this === type) current = change(value)
            else Object.defineProperty(this, key, { value, configurable: true, enumerable: true, writable: true })
        }
    })
}

/** Whether a class is an Angular component */
export const isComponent = (type: object): boolean => definitionOf(type, 'ɵcmp') !== undefined

/** What a class is for Angular */
export function typeOfClass(type: any): ComponentType {
    if (typeof type !== 'function') return 'other'
    if (type.ɵcmp) return 'component'
    if (type.ɵdir) return 'directive'
    if (type.ɵpipe) return 'pipe'
    return type.ɵprov ? 'service' : 'other'
}

/** Whether a value is a service: an object of a class with @Injectable */
export const isService = (value: any): boolean => typeof value.constructor === 'function' && !!value.constructor.ɵprov

/**
 * Adds providers to a component
 * @param {Function} type its class
 * @param {Provider[]} providers
 */
export function addProviders(type: object, providers: Provider[]): void {
    changeDefinition(type, 'ɵcmp', definition => {
        const before = definition.providersResolver
        ;(ɵɵProvidersFeature as (providers: Provider[]) => (definition: any) => void)(providers)(definition)
        const added = definition.providersResolver
        if (before) {
            definition.providersResolver = (...args: unknown[]) => {
                before(...args)
                added(...args)
            }
        }
        return definition
    })
}

/**
 * Runs something around the creation of every object of a class, where inject() is possible
 * @param {Function} type
 * @param {Function} around gets a function that creates the object, and returns that object
 */
export function aroundCreation(type: object, around: (create: () => unknown) => unknown): void {
    if (compiled.has(type) && definitionOf(type, 'ɵfac')?.isChanged) return
    if (definitionOf(type, 'ɵfac')) {
        changeDefinition(type, 'ɵfac', factory => Object.assign(
            (other: unknown) => around(() => factory(other)), { isChanged: true }
        ))
    }
    // a service of the whole application is created by the factory in its other definition
    const injectable = definitionOf(type, 'ɵprov')
    if (injectable?.factory) {
        const create = injectable.factory
        injectable.factory = (other: unknown) => around(() => create(other))
    }
}

/** The inner part of a signal, computed or resource */
export const nodeOf = (value: any): ReactiveNode | undefined => value?.[SIGNAL]

/** The value of a signal before its first change, without reading it as a signal */
export function valueOfNode(node: any): unknown {
    // a linked signal that was never read has a mark instead of a value
    return typeof node.value === 'symbol' ? undefined : node.value
}

/** Everything a computed or effect depends on, also indirectly, and the node itself */
export function dependenciesOf(node: any): Set<ReactiveNode> {
    const found = new Set<ReactiveNode>()
    const add = (next: any) => {
        if (!next || found.has(next)) return
        found.add(next)
        for (let link = next.producers; link; link = link.nextProducer) add(link.producer)
    }
    add(node)
    return found
}

/**
 * Tells about every change of a signal
 * @returns a function that stops it
 */
export function onSignalChange(listener: (node: ReactiveNode) => void): () => void {
    const before = setPostSignalSetFn(node => {
        before?.(node)
        listener(node)
    })
    return () => { setPostSignalSetFn(before) }
}

/** Positions in Angular's list of everything in a view */
const HOST = 0, PARENT = 3

/**
 * Finds the component that has a resource in one of its fields
 * @returns undefined for a resource of a service
 */
export function findInView(resource: any): { owner: object, name: string, host?: Element } | undefined {
    const view = nodeOf(resource.effectRef) as { view?: any } | undefined
    if (!Array.isArray(view?.view)) return undefined
    for (const owner of view.view) {
        if (typeof owner !== 'object' || owner === null || Array.isArray(owner)) continue
        const fields = Object.entries(Object.getOwnPropertyDescriptors(owner))
        const field = fields.find(([, { value }]) => value === resource)
        if (!field) continue
        let around = view.view
        while (Array.isArray(around) && !(around[HOST] instanceof Element)) around = around[PARENT]
        return { owner, name: field[0], host: around?.[HOST] }
    }
    return undefined
}

/** What Angular offers to its developer tools; only in development builds */
interface DebugTools {
    getOwningComponent?: (element: Element) => object | null
    getHostElement?: (component: object) => Element | null
}

/**
 * The components around an element, from the one whose template has it. It also works in a dialog or a list of
 * options, which are not inside their component on the page.
 */
export function componentsOfTemplate(element: Element): object[] {
    const { getOwningComponent, getHostElement } = (globalThis as { ng?: DebugTools }).ng ?? {}
    const found: object[] = []
    if (!getOwningComponent || !getHostElement) return found
    for (let next: Element | null = element; next;) {
        const component = getOwningComponent(next)
        if (!component || found.includes(component)) break
        found.push(component)
        next = getHostElement(component)
    }
    return found
}

/** Whether a value is a resource */
export const isResource = (value: any): boolean => typeof value.reload === 'function' && isSignal(value.value)

/**
 * Runs something around every load of a resource(), rxResource() or httpResource()
 * @param {Function} around
 * @returns a function that stops it
 */
export function aroundLoads(around: (load: ResourceLoad) => unknown): () => void {
    const sample: any = resource({ loader: async () => undefined })
    const prototype = Object.getPrototypeOf(sample)
    const { loadEffect } = prototype
    const isKnown = typeof loadEffect === 'function' && typeof sample.loaderFn === 'function'
        && nodeOf(sample.extRequest) !== undefined
    sample.destroy()
    if (!isKnown) {
        reportProblem('resources can not be followed with this version of Angular')
        return () => { }
    }
    const changed = new WeakSet<object>()
    prototype.loadEffect = function (this: any) {
        safely(() => {
            if (changed.has(this) || typeof this.loaderFn !== 'function') return
            changed.add(this)
            const loader: Loader = this.loaderFn
            this.loaderFn = (request: LoaderRequest) => around({
                resource: this,
                node: nodeOf(this.extRequest),
                params: request.params,
                abortSignal: request.abortSignal,
                load: () => loader(request)
            })
        })
        return loadEffect.call(this)
    }
    return () => { prototype.loadEffect = loadEffect }
}
