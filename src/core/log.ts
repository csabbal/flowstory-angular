import { getConfig, isEnabled } from './config'
import { describe } from './describe'
import { reportProblem, safely } from './safely'
import { DATABASE_LIMIT_MS, FlowStore, MemoryStore, NO_ANSWER, openStore } from './storage'
import { ComponentType, FlowEntry, FlowLayer, FlowSummary, NewFlowEntry } from './types'
import { within } from './within'

const WRITE_AFTER_MS = 200
const HOUR = 3_600_000
/** So many entries of this page load are also kept in memory, for the case that the database gets stuck */
const MAX_RECENT = 5000

const LAYERS: Record<ComponentType, FlowLayer> = {
    component: 'interface',
    directive: 'interface',
    pipe: 'interface',
    service: 'domain',
    resource: 'infrastructure',
    client: 'infrastructure',
    other: 'unknown'
}

type Listener = (entry: FlowEntry) => void

let store: Promise<FlowStore> | undefined
let seq = 0
let waiting: FlowEntry[] = []
let recent: FlowEntry[] = []
let timer: ReturnType<typeof setTimeout> | undefined
/** The end of the last write, so that a reader sees everything written before */
let written: Promise<void> = Promise.resolve()
const flows = new Map<string, FlowSummary>()
const changed = new Set<string>()
const listeners = new Set<Listener>()

function currentStore(): Promise<FlowStore> {
    return store ??= openStore().then(opened => {
        opened.deleteBefore(Date.now() - getConfig().keepHours * HOUR).catch(reportProblem)
        return opened
    })
}

/**
 * Uses another store and forgets everything that was recorded, for tests
 * @param {FlowStore | undefined} other undefined goes back to the store of the browser
 */
export function useStore(other: FlowStore | undefined): void {
    store = other && Promise.resolve(other)
    waiting = []
    recent = []
    written = Promise.resolve()
    clearTimeout(timer)
    timer = undefined
    flows.clear()
    changed.clear()
}

/** The only place that writes an entry. A problem here must never reach the application. */
export function write(entry: NewFlowEntry): void {
    if (!isEnabled()) return
    safely(() => {
        const layer = entry.componentType && (entry.layer ?? LAYERS[entry.componentType])
        const full: FlowEntry = {
            v: 1, app: getConfig().app, ts: Date.now(), seq: ++seq, ...withoutUndefined(entry), ...layer && { layer }
        }
        summarize(full)
        waiting.push(full)
        recent.push(full)
        if (recent.length > 2 * MAX_RECENT) recent = recent.slice(-MAX_RECENT)
        timer ??= setTimeout(() => void flush(), WRITE_AFTER_MS)
        if (getConfig().console) writeToConsole(full)
        listeners.forEach(listener => listener(full))
    })
}

/** The values are an object beside the line, so that they can be opened in the developer tools */
function writeToConsole(entry: FlowEntry): void {
    const values = withoutUndefined({ input: entry.input, output: entry.output })
    console.info(lineOf(entry), ...Object.keys(values).length > 0 ? [values] : [])
}

const withoutUndefined = <T extends object>(value: T) =>
    Object.fromEntries(Object.entries(value).filter(([, property]) => property !== undefined)) as T

function summarize({ flowId, event, message, app, ts, component, visitId }: FlowEntry): void {
    const flow = flows.get(flowId) ?? {
        flowId, name: '', app, startedAt: ts, endedAt: null, lastAt: ts, lastUserAt: null, failed: false
    }
    flow.lastAt = ts
    if (event === 'flow-starts') Object.assign(flow, { name: message ?? '', visitId })
    if (event === 'flow-ends') flow.endedAt = ts
    if (event === 'user') flow.lastUserAt = ts
    if (event === 'failed' && component !== undefined) flow.failed = true
    flows.set(flowId, flow)
    changed.add(flowId)
}

/** Writes what is waiting to the store */
export function flush(): Promise<void> {
    clearTimeout(timer)
    timer = undefined
    if (waiting.length === 0) return written
    const entries = waiting
    const summaries = [...changed].map(flowId => ({ ...flows.get(flowId)! }))
    waiting = []
    changed.clear()
    // at once, not after the write before it, because the page may be closing
    const write = withStore(opened => opened.add(entries, summaries))
    return written = Promise.all([written, write]).then(() => undefined, reportProblem)
}

/** Uses the store; when it does not answer, everything goes on in memory */
async function withStore<T>(use: (opened: FlowStore) => Promise<T>): Promise<T> {
    const used = currentStore()
    const opened = await used
    try {
        return await within(use(opened), DATABASE_LIMIT_MS, NO_ANSWER)
    } catch (error) {
        if ((error as Error)?.message !== NO_ANSWER) throw error
        // another step may have changed the store already
        if (store === used) store = Promise.resolve(copyInMemory())
        return use(await currentStore())
    }
}

function copyInMemory(): FlowStore {
    reportProblem(`${NO_ANSWER}, so only what happened since the page was loaded can be sent. `
        + 'Closing other tabs of the application and reloading may help.')
    const memory = new MemoryStore()
    void memory.add(recent, flowsSinceStart())
    return memory
}

/** Writes what is waiting as soon as the user leaves the page, because the timer may not run any more */
export function flushWhenHidden(): () => void {
    const onHidden = () => { if (document.visibilityState === 'hidden') void flush() }
    const onLeave = () => void flush()
    document.addEventListener('visibilitychange', onHidden)
    window.addEventListener('pagehide', onLeave)
    return () => {
        document.removeEventListener('visibilitychange', onHidden)
        window.removeEventListener('pagehide', onLeave)
    }
}

/** The flows of this page load, the last one with a user action at the end */
export function flowsSinceStart(): FlowSummary[] {
    return [...flows.values()].sort((a, b) => (a.lastUserAt ?? 0) - (b.lastUserAt ?? 0))
}

/**
 * Tells about every entry when it is written
 * @returns a function that stops it
 */
export function onEntry(listener: Listener): () => void {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
}

/** The stored flows, the one with the latest action first */
export async function listFlows(): Promise<FlowSummary[]> {
    await flush()
    const latest = ({ lastUserAt, startedAt }: FlowSummary) => lastUserAt ?? startedAt
    return (await withStore(opened => opened.flows())).sort((a, b) => latest(b) - latest(a))
}

/**
 * The entries of a flow, in the order in which they were written
 * @param {string} flowId
 */
export async function getFlowEntries(flowId: string): Promise<FlowEntry[]> {
    await flush()
    return withStore(opened => opened.entries(flowId))
}

/** The readable form of an entry, like a line in the log of a backend */
export function lineOf(entry: FlowEntry): string {
    const { ts, flowId, component, method, event, message, durationMs, description, input, output, error } = entry
    const time = new Date(ts).toISOString()
    if (event === 'user') {
        return `${time} (${flowId}): [User] [${method}] ${message}${component ? ` in ${component}` : ''}`
            + (entry.part ? ` (${entry.part})` : '')
    }
    const place = [component, method].filter(Boolean).map(name => `[${name}]`).join(' ')
    const details: Partial<Record<FlowEntry['event'], string | undefined>> = {
        starts: description,
        finished: `${durationMs}ms`,
        failed: `${durationMs}ms ${error?.name}: ${error?.message}`,
        changed: `${describe(input)} > ${describe(output)}`
    }
    const detail = details[event] ?? message
    return `${time} (${flowId}): ${place ? `${place} ` : ''}${event}${detail ? ` - ${detail}` : ''}`
}
