import { newId } from './ids'
import { write } from './log'

/** One run of a use case */
export interface Flow {
    readonly id: string
    readonly name: string
    readonly scope: FlowScope
    ended: boolean
}

const open = new Set<FlowScope>()

/**
 * The place where a use case happens, usually a component. It has one flow at a time. When that has ended and the
 * user goes on, the next one starts.
 */
export class FlowScope {
    private flow?: Flow
    private isClosed = false

    /**
     * @param {Function} getName gives the name of the use case. When it changes, as for a page, a new flow starts.
     * @param options isPage: the page itself, which is used when no component is marked;
     * openedBy: the ID of the flow from which this one was opened
     */
    constructor(
        private readonly getName: () => string,
        private readonly options: { isPage?: boolean, openedBy?: string } = {}
    ) {
        if (!this.isPage) open.add(this)
    }

    get isPage(): boolean {
        return this.options.isPage === true
    }

    /** The running or the last flow as it is; undefined when none has started yet */
    get latest(): Flow | undefined {
        return this.flow
    }

    /** The running flow; starts one when there is none. For everything the user or a method begins. */
    current(): Flow {
        const flow = this.last()
        return flow.ended && !this.isClosed ? this.start() : flow
    }

    /** The running or the last flow. For everything that only follows, and must not start a new flow. */
    last(): Flow {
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
        this.flow = { id: newId(), name: this.getName(), scope: this, ended: false }
        const { openedBy } = this.options
        write({ event: 'flow-starts', flowId: this.flow.id, message: this.flow.name, openedBy })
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
 * The most likely place of something whose cause is not known: the only one with a running flow, or the page.
 * A place whose flow has ended is not used, because only the user or its own methods may begin the next one.
 */
export function likelyScope(): FlowScope {
    const running = [...open].filter(({ latest }) => !latest?.ended)
    return running.length === 1 ? running[0] : page
}
