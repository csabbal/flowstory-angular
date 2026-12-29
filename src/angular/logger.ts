import { callerOf } from '../core/context'
import { describeValue } from '../core/describe'
import { likelyScope } from '../core/flows'
import { isEnabled } from '../core/config'
import { write } from '../core/log'
import { safely } from '../core/safely'
import { ownerOf } from './places'

/** Writes notes into the flow */
export class FlowLogger {
    /** @param {object} owner the object that writes the notes */
    constructor(private readonly owner: object) { }

    /**
     * Writes a note
     * @param {string} message
     * @param {unknown} data
     */
    info(message: string, data?: unknown): void {
        if (!isEnabled()) return
        safely(() => {
            const { component, componentType, layer, scope } = ownerOf(this.owner)
            const caller = callerOf()
            const flow = caller?.flow ?? (scope ?? likelyScope()).last()
            write({
                event: 'note', flowId: flow.id, callId: caller?.callId ?? null, callerId: null, component,
                componentType, layer, method: caller?.method, message: String(describeValue(message)),
                input: describeValue(data), ...!caller && !scope && { assumed: true as const }
            })
        })
    }
}

/**
 * Creates a logger for notes; for a field of a component or service
 * @param {object} owner usually "this"
 */
export const injectLogger = (owner: object): FlowLogger => new FlowLogger(owner)
