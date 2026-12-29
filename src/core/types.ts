/** What an entry says. "starts", "finished", "failed" and "note" are the same as in the log of a backend. */
export type FlowEntryType = 'flow-starts' | 'flow-ends' | 'opened' | 'closed' | 'user' | 'changed'
    | 'starts' | 'finished' | 'failed' | 'note'

/** What kind of component an entry belongs to */
export type ComponentType = 'component' | 'directive' | 'pipe' | 'service' | 'resource' | 'client' | 'other'

/** The layers of an application, from the outside in; the same as in @flowstory/node */
export type FlowLayer = 'interface' | 'application' | 'domain' | 'infrastructure' | 'unknown'

/** One entry of the log of a flow */
export interface FlowEntry {
    v: 1
    event: FlowEntryType
    app: string
    /** When it was written, in ms */
    ts: number
    /** Counts all entries of a page load */
    seq: number
    /** One use case, such as "place an order" */
    flowId: string
    /** Only on API requests; the backend has the same ID in its log */
    requestId?: string
    callId?: string | null
    /** The call that caused this one, null when there is none or it is not known */
    callerId?: string | null
    /** The flow is only likely, because the cause is not known */
    assumed?: true
    /** On the start of a flow that was opened from another one, such as a dialog */
    openedBy?: string
    /** On the start of a flow: everything the user did in this tab without a long pause */
    visitId?: string
    component?: string
    /** The component without a decorator in which the user did something, inside the one of "component" */
    part?: string
    componentType?: ComponentType
    layer?: FlowLayer
    method?: string
    description?: string
    capability?: string
    componentDescription?: string
    /** The host of an API request */
    target?: string
    input?: unknown
    output?: unknown
    error?: { name: string, message: string }
    durationMs?: number
    /** The text of a note, the name of a flow, or what the user did */
    message?: string
}

/** What is needed to write an entry; the rest is added by the log */
export type NewFlowEntry = Omit<FlowEntry, 'v' | 'app' | 'ts' | 'seq' | 'layer'> & { layer?: FlowLayer }

/** One row of the list of flows */
export interface FlowSummary {
    flowId: string
    /** Flows with the same one belong to one visit */
    visitId?: string
    name: string
    app: string
    startedAt: number
    /** null while the flow is open, or when the page was closed before its end */
    endedAt: number | null
    /** The last entry of any kind */
    lastAt: number
    /** The last thing the user did in it */
    lastUserAt: number | null
    failed: boolean
}

/** What an application gives to provideFlowStory; only the name is required */
export interface FlowStoryOptions {
    app: string
    /** Default: on in development builds, off in production */
    enabled?: boolean
    /** Addresses that get the IDs, besides the address of the application itself */
    backends?: string[]
    /** Addresses that get the IDs, but whose query, body and answer are not recorded, such as a login server */
    privateBackends?: string[]
    /** Of each input and output; 0 means no limit */
    maxLength?: number
    /** More words that make the key of a value sensitive */
    maskKeys?: string[]
    /** Also writes a readable line to the console */
    console?: boolean
    /** How long flows are stored in the browser */
    keepHours?: number
    /** The button in the corner */
    panel?: boolean
    description?: string
    version?: string
    capabilities?: Record<string, string>
}

/** The settings in use */
export type FlowStoryConfig = Required<FlowStoryOptions>

/** What sendLogs sends to the collector */
export interface FlowLog {
    v: 1
    app: { app: string, description?: string, version?: string, capabilities?: Record<string, string> }
    flow: FlowSummary
    entries: FlowEntry[]
}
