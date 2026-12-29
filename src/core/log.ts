import { getConfig, isEnabled } from './config'
import { describe } from './describe'
import { reportProblem, safely } from './safely'
import { FlowStore, openStore } from './storage'
import { ComponentType, FlowEntry, FlowLayer, FlowSummary, NewFlowEntry } from './types'

const WRITE_AFTER_MS = 200
const HOUR = 3_600_000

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

function summarize({ flowId, event, message, app, ts, component }: FlowEntry): void {
    const flow = flows.get(flowId) ?? {
        flowId, name: '', app, startedAt: ts, endedAt: null, lastAt: ts, lastUserAt: null, failed: false
    }
    flow.lastAt = ts
    if (event === 'flow-starts') flow.name = message ?? ''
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
    const before = written
    return written = currentStore()
        .then(opened => Promise.all([before, opened.add(entries, summaries)]))
        .then(() => undefined, reportProblem)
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
    return (await (await currentStore()).flows()).sort((a, b) => latest(b) - latest(a))
}

/**
 * The entries of a flow, in the order in which they were written
 * @param {string} flowId
 */
export async function getFlowEntries(flowId: string): Promise<FlowEntry[]> {
    await flush()
    return (await currentStore()).entries(flowId)
}

/** The readable form of an entry, like a line in the log of a backend */
export function lineOf(entry: FlowEntry): string {
    const { ts, flowId, component, method, event, message, durationMs, description, input, output, error } = entry
    const time = new Date(ts).toISOString()
    if (event === 'user') {
        return `${time} (${flowId}): [User] [${method}] ${message}${component ? ` in ${component}` : ''}`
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
