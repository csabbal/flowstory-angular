import { DOCUMENT, Injectable, Injector, inject } from '@angular/core'
import type { ListenerOptions } from '@angular/core'
import { EVENT_MANAGER_PLUGINS, EventManagerPlugin } from '@angular/platform-browser'
import { nextEvent, runInEvent, setOpening } from '../core/context'
import type { Call } from '../core/context'
import { isEnabled } from '../core/config'
import { maskText } from '../core/describe'
import { likelyScope } from '../core/flows'
import type { Flow } from '../core/flows'
import { newId } from '../core/ids'
import { write } from '../core/log'
import { safely } from '../core/safely'
import { componentsOfTemplate } from './internals'
import { componentAround, nameOf, optionsOf, ownerOf, scopeOf } from './places'

/** Element of the button in the corner, whose events are not part of the application */
export const PANEL = 'flowstory-panel'

const EVENTS = ['click', 'dblclick', 'submit', 'input', 'change', 'drop']
/** A single key, such as keydown.enter; not every key press */
const KEY = /^key(down|up)\../
const CONTROLS = 'button, a, input, textarea, select, form, summary, [contenteditable], [role=button], [role=option],'
    + ' [role=menuitem], [role=tab], [role=checkbox], [role=switch]'
const FIELDS = 'input, textarea, select, [contenteditable]'
const NOT_TYPED = ['checkbox', 'radio', 'button', 'submit', 'reset', 'image', 'file', 'range', 'color']
const LABEL_LENGTH = 60
/** Key presses with a longer pause between them are two changes */
const TYPING_PAUSE_MS = 2000

const calls = new WeakMap<Event, Call>()
/** A submit follows at once from the click on its button */
const SUBMIT_AFTER_MS = 1000
const LIBRARY = /^(Mat|Cdk)[A-Z]/

let clicked: { control: Element, call: Call, at: number } | undefined
let typing: { element: Element, call: Call, at: number } | undefined

/** Angular asks this for every (click)="..." in a template. It adds the user's action, and Angular does the rest. */
@Injectable()
export class FlowEventPlugin extends EventManagerPlugin {
    private readonly injector = inject(Injector)
    private others?: EventManagerPlugin[]

    constructor() {
        super(inject(DOCUMENT))
    }

    override supports(name: string): boolean {
        return EVENTS.includes(name) || KEY.test(name)
    }

    override addEventListener(
        element: HTMLElement, name: string, handler: (event: Event) => unknown, options?: ListenerOptions
    ) {
        // the same order as in Angular: the last one is asked first
        this.others ??= this.injector.get(EVENT_MANAGER_PLUGINS).filter(plugin => plugin !== this).reverse()
        const next = this.others.find(plugin => plugin.supports(name))
        if (!next) throw new Error(`No event manager plugin found for event ${name}`)
        const recorded = (event: Event) => {
            const call = isEnabled() ? safely(() => callOf(event)) : undefined
            return call ? runInEvent(call, () => handler(event)) : handler(event)
        }
        return next.addEventListener(element, name, recorded, options)
    }
}

/** An event can have handlers on several elements, but the user did only one thing */
function callOf(event: Event): Call | undefined {
    const known = calls.get(event)
    if (known) return known
    const target = event.composedPath()[0] ?? event.target
    if (!(target instanceof Element) || isInPanel(target)) return undefined
    const call = typingCall(event, target) ?? submittingCall(event) ?? newCall(event, target)
    calls.set(event, call)
    return call
}

function isInPanel(element: Element): boolean {
    const root = element.getRootNode()
    return root instanceof ShadowRoot && root.host.localName === PANEL
}

const isField = ({ type }: Event) => type === 'input' || type === 'change'

function isTypedInto(element: Element): boolean {
    return element.matches(FIELDS) && element.localName !== 'select'
        && !(element instanceof HTMLInputElement && NOT_TYPED.includes(element.type))
}

/** The change of a field that is still going on */
function typingCall(event: Event, element: Element): Call | undefined {
    if (!isField(event) || typing?.element !== element || typing.call.flow.ended) return undefined
    // "change" comes when the field is left, however long that takes
    if (event.type === 'input' && Date.now() - typing.at > TYPING_PAUSE_MS) return undefined
    typing.at = Date.now()
    return typing.call
}

/** Clicking a button and sending its form is one action */
function submittingCall(event: Event): Call | undefined {
    const button = event.type === 'submit' ? (event as SubmitEvent).submitter : null
    if (!button || !clicked?.control.contains(button) || clicked.call.flow.ended) return undefined
    return Date.now() - clicked.at < SUBMIT_AFTER_MS ? clicked.call : undefined
}

/** The component with a decorator around an element, and the one without in which the element is */
function placeOf(element: Element) {
    const around = componentsOfTemplate(element)
    const known = around.find(scopeOf) ?? componentAround(element)
    const own = around.find(component => component === known || !LIBRARY.test(nameOf(component)))
    return { known, owner: known ?? own, part: known && own && own !== known ? nameOf(own) : undefined }
}

function newCall(event: Event, target: Element): Call {
    const control = target.closest(CONTROLS) ?? target
    const { known, owner, part } = placeOf(control)
    const scope = (known && scopeOf(known)) ?? likelyScope()
    const isTyping = isField(event) && isTypedInto(target)
    const about = owner ? ownerOf(owner) : undefined
    const method = event.type.startsWith('key') ? `${event.type} ${(event as KeyboardEvent).key}` : event.type
    const showsText = !known || optionsOf(known)?.labels !== false
    // putting the cursor into a field, or a click beside the fields: only worth an entry when something follows
    const canBeNothing = event.type === 'click' && (control.localName === 'form' || isTypedInto(control))
    const ts = Date.now()
    const callId = newId()
    let flow: Flow | undefined, isWritten = false
    const getFlow = () => flow ??= canBeNothing ? scope.current() : scope.begin()
    const announce = () => {
        if (isWritten) return
        isWritten = true
        write({
            event: 'user', flowId: getFlow().id, callId, callerId: null, component: about?.component, part,
            componentType: about?.componentType, layer: about?.layer, method,
            message: `${kindOf(control)}${labelOf(control, showsText)}${isTyping ? ' changed' : ''}`,
            ...!known && !scope.isPage && { assumed: true as const }
        })
    }
    const call: Call = {
        get flow() { return getFlow() },
        callId, event: nextEvent(), component: about?.component ?? 'page', method, isTyping, announce
    }
    if (!canBeNothing) announce()
    setOpening(undefined)
    typing = isTyping ? { element: target, call, at: ts } : undefined
    clicked = event.type === 'click' && !canBeNothing ? { control, call, at: ts } : undefined
    return call
}

function kindOf(element: Element): string {
    if (element.localName === 'a') return 'link'
    if (element instanceof HTMLInputElement) return NOT_TYPED.includes(element.type) ? element.type : 'field'
    return element.localName === 'textarea' ? 'field' : element.getAttribute('role') ?? element.localName
}

/** The name of a control as the user sees it, never the value of a field */
function labelOf(element: Element, showsText: boolean): string {
    const attribute = (name: string) => element.getAttribute(name)?.trim()
    const labels = (element as HTMLInputElement).labels
    const isControl = element.matches(CONTROLS)
    const isCaption = element instanceof HTMLInputElement && ['button', 'submit', 'reset'].includes(element.type)
    let label: string | undefined
    if (element.matches(FIELDS)) {
        label = isCaption ? element.value : (labels?.length ? visibleText(labels[0]) : '') || attribute('aria-label')
            || attribute('placeholder') || attribute('formcontrolname') || attribute('name') || element.id
    } else if (element.localName === 'form') {
        label = attribute('aria-label') || attribute('name') || element.id
    } else if (showsText && isControl) {
        label = attribute('aria-label') || visibleText(element) || attribute('title')
    }
    const text = maskText((label || element.id).replace(/\s+/g, ' ').slice(0, 1000))
    if (!text) return ''
    return ` "${text.length > LABEL_LENGTH ? `${text.slice(0, LABEL_LENGTH)}...` : text}"`
}

/** Without icons, whose names would be read as text, and without the content of fields */
function visibleText(element: Element): string {
    return [...element.childNodes].map(node => {
        if (node instanceof Text) return node.data
        if (!(node instanceof Element) || node.matches(`[aria-hidden=true], svg, style, script, ${FIELDS}`)) return ''
        return visibleText(node)
    }).join(' ').replace(/\s+/g, ' ').trim()
}
