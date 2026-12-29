import { DestroyRef, ElementRef, inject } from '@angular/core'
import { callerOf } from '../core/context'
import { isEnabled } from '../core/config'
import { FlowScope, page } from '../core/flows'
import { write } from '../core/log'
import { safely } from '../core/safely'
import { addProviders, aroundCreation, isComponent } from './internals'
import { FLOW_SCOPE, createIn, isDescribed, optionsOf, ownerOf, setScope } from './places'
import { nameFields } from './signals'

const components = new WeakMap<Element, object>()
const known = new WeakSet<object>()
const flowNames = new WeakMap<object, string>()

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

/** Remembers for each object of a class where Angular created it. Called by all decorators; only the first counts. */
export function followInstances(type: object): void {
    if (known.has(type)) return
    known.add(type)
    safely(() => aroundCreation(type, create => {
        if (!isEnabled()) return create()
        const scope = safely(findScope)
        const instance = createIn(scope, create)
        if (typeof instance === 'object' && instance !== null) safely(() => onCreated(instance, scope))
        return instance
    }))
}

const created = new WeakSet<object>()

/** The place of the object that is being created; undefined for something that the whole application shares */
function findScope(): FlowScope | undefined {
    const scope = inject(FLOW_SCOPE)
    if (!scope.isPage) return scope
    // a dialog is outside of the component that opened it, but it belongs to the same flow
    const isInTemplate = inject(ElementRef, { optional: true }) !== null
    return isInTemplate ? callerOf()?.flow.scope ?? scope : undefined
}

function onCreated(instance: object, scope: FlowScope | undefined): void {
    // the factory of a subclass can run the one of its base class
    if (created.has(instance)) return
    created.add(instance)
    if (scope) setScope(instance, scope)
    nameFields(instance, isDescribed(instance) && optionsOf(instance)?.signals !== false)

    const owner = ownerOf(instance)
    if (owner.componentType !== 'component') return
    components.set(inject(ElementRef).nativeElement, instance)
    if (!isDescribed(instance)) return
    recordLife(instance, scope ?? page)
}

function recordLife(instance: object, scope: FlowScope): void {
    const { component, componentType, layer } = ownerOf(instance)
    const about = { component, componentType, layer }
    const caller = callerOf()
    // it opens because of its caller, but a component with a flow of its own opens that flow
    const flow = caller && caller.flow.scope === scope ? caller.flow : scope.last()
    write({
        ...about, event: 'opened', flowId: flow.id, callerId: caller?.flow === flow ? caller.callId : null
    })
    const isOwnFlow = flowNames.has(instance.constructor)
    inject(DestroyRef).onDestroy(() => {
        // the address of a page has already changed when its component closes, so its flow must not be asked again
        const last = scope.isPage ? flow : scope.latest ?? flow
        write({ ...about, event: 'closed', flowId: last.id, callerId: null })
        if (isOwnFlow) scope.close()
    })
}

/**
 * Makes a component the place of a use case
 * @param {Function} type its class
 * @param {string} name of the use case
 * @returns false when the class is not a component
 */
export function startFlowWith(type: object, name: string): boolean {
    if (!isComponent(type)) return false
    flowNames.set(type, name)
    addProviders(type, [{
        provide: FLOW_SCOPE,
        useFactory: () => {
            const outer = inject(FLOW_SCOPE, { skipSelf: true })
            const openedBy = callerOf()?.flow.id ?? (outer.isPage ? undefined : outer.latest?.id)
            return new FlowScope(() => name, { openedBy })
        }
    }])
    return true
}
