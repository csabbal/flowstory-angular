import { newId } from './ids'
import { write } from './log'
import { currentVisit } from './visit'

/** One run of a use case */
export interface Flow {
    readonly id: string
    readonly name: string
    readonly scope: FlowScope
    ended: boolean
}

interface ScopeOptions {
    /** The page itself, which is used when no component is marked */
    isPage?: boolean
    /** The place around this one. This one has a flow only while the user does something in it. */
    outer?: FlowScope
    /** The ID of the flow from which this one was opened */
    openedBy?: string
}

const open = new Set<FlowScope>()

/**
 * The place where a use case happens, usually a component. It has one flow at a time. When that has ended and the
 * user goes on, the next one starts.
 */
export class FlowScope {
    private flow?: Flow
    private isClosed = false

    /** @param {Function} getName gives the name of the use case. When it changes, as for a page, a new flow starts. */
    constructor(private readonly getName: () => string, private readonly options: ScopeOptions = {}) {
        if (!this.isPage) open.add(this)
    }

    get isPage(): boolean {
        return this.options.isPage === true
    }

    get outer(): FlowScope | undefined {
        return this.options.outer
    }

    /** The running or the last flow as it is; undefined when none has started yet */
    get latest(): Flow | undefined {
        return this.flow
    }

    /** Whether something without a known cause can belong to it */
    get isRunning(): boolean {
        return this.flow ? !this.flow.ended : !this.outer
    }

    /** The flow of something the user does here; starts one when there is none */
    begin(): Flow {
        const flow = this.own()
        return flow.ended && !this.isClosed ? this.start() : flow
    }

    /** The flow of something that begins without the user, such as a timer */
    current(): Flow {
        return this.outer && !this.isRunning ? this.outer.current() : this.begin()
    }

    /** The running or the last flow. For everything that only follows, and must not start a new flow. */
    last(): Flow {
        return this.outer && !this.isRunning ? this.outer.last() : this.own()
    }

    private own(): Flow {
        if (!this.flow) return this.start()
        if (this.flow.name === this.getName()) return this.flow
        this.end()
        return this.start()
    }

    /** Ends the running flow */
    end(): void {
        if (!this.flow || this.flow.ended) return
        this.flow.ended = true
        write({ event: 'flow-ends', flowId: this.flow.id, message: this.flow.name })
    }

    /** The place is gone; whatever still happens belongs to the last flow */
    close(): void {
        this.end()
        this.isClosed = true
        open.delete(this)
    }

    private start(): Flow {
        const openedBy = this.outer?.last().id ?? this.options.openedBy
        this.flow = { id: newId(), name: this.getName(), scope: this, ended: false }
        write({
            event: 'flow-starts', flowId: this.flow.id, message: this.flow.name, openedBy, visitId: currentVisit()
        })
        return this.flow
    }
}

let getPageName = () => 'page'

/** Sets how the flow of the page is called, usually by its address */
export function usePageName(getName: () => string): void {
    getPageName = getName
}

/** The flow of the page, when no component is marked */
export const page = new FlowScope(() => getPageName(), { isPage: true })

/**
 * The most likely place of something whose cause is not known: the only one with a running flow, the one around all
 * others, or the page. A place whose flow has ended is not used, because only the user or its own methods may begin
 * the next one.
 */
export function likelyScope(): FlowScope {
    const running = [...open].filter(({ isRunning }) => isRunning)
    const outermost = running.filter(({ outer }) => !outer || !running.includes(outer))
    return outermost.length === 1 ? outermost[0] : page
}
