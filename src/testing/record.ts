import { configure } from '../core/config'
import { onEntry, useStore } from '../core/log'
import { MemoryStore } from '../core/storage'
import type { FlowEntry, FlowStoryOptions } from '../core/types'

/** Starts with an empty log, and collects what is written */
export function record(options: Partial<FlowStoryOptions> = {}) {
    const entries: FlowEntry[] = []
    configure({ app: 'test', enabled: true, ...options })
    useStore(new MemoryStore())
    const stop = onEntry(entry => { entries.push(entry) })
    const nameOf = ({ component, method }: FlowEntry) => `${component}.${method}`
    const pathOf = (entry: FlowEntry): string => {
        const caller = entries.find(({ event, callId }) => event === 'starts' && callId === entry.callerId)
        return (caller ? `${pathOf(caller)} > ` : '') + nameOf(entry)
    }
    return {
        entries,
        of: (event: FlowEntry['event']) => entries.filter(entry => entry.event === event),
        /** Every call with its callers */
        paths: () => entries.filter(({ event }) => event === 'starts').map(pathOf),
        stop: () => {
            stop()
            configure(undefined)
            useStore(undefined)
        }
    }
}

export const wait = (ms = 0) => new Promise<void>(resolve => setTimeout(resolve, ms))
