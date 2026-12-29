import { reportProblem } from './safely'
import { FlowEntry, FlowSummary } from './types'
import { within } from './within'

const DATABASE = 'flowstory'
/** Another tab can keep the database locked, so nothing waits longer for it */
export const DATABASE_LIMIT_MS = 3000
export const NO_ANSWER = 'the database of the browser does not answer'

/** Where flows are kept until they are sent */
export interface FlowStore {
    add(entries: FlowEntry[], flows: FlowSummary[]): Promise<void>
    entries(flowId: string): Promise<FlowEntry[]>
    flows(): Promise<FlowSummary[]>
    /** Deletes the flows whose last entry is older */
    deleteBefore(time: number): Promise<void>
}

/** Keeps flows only until the page is closed; used when the browser has no IndexedDB */
export class MemoryStore implements FlowStore {
    /** By their number, so that an entry that is added again is there only once */
    private readonly allEntries = new Map<number, FlowEntry>()
    private readonly allFlows = new Map<string, FlowSummary>()

    async add(entries: FlowEntry[], flows: FlowSummary[]) {
        entries.forEach(entry => this.allEntries.set(entry.seq, entry))
        flows.forEach(flow => this.allFlows.set(flow.flowId, flow))
    }

    async entries(flowId: string) {
        return [...this.allEntries.values()].filter(entry => entry.flowId === flowId).sort((a, b) => a.seq - b.seq)
    }

    async flows() {
        return [...this.allFlows.values()]
    }

    async deleteBefore() { }
}

const resultOf = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
})

const endOf = (transaction: IDBTransaction) => new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = transaction.onabort = () => reject(transaction.error)
})

/** Keeps flows in IndexedDB, so they survive a reload of the page */
export class DatabaseStore implements FlowStore {
    private constructor(private readonly database: IDBDatabase) { }

    static async open(name = DATABASE): Promise<DatabaseStore> {
        const request = indexedDB.open(name, 1)
        request.onupgradeneeded = () => {
            request.result.createObjectStore('entries', { autoIncrement: true }).createIndex('flowId', 'flowId')
            request.result.createObjectStore('flows', { keyPath: 'flowId' }).createIndex('lastAt', 'lastAt')
        }
        const database = await resultOf(request)
        // a newer version of the package in another tab must be able to change the database
        database.onversionchange = () => database.close()
        return new DatabaseStore(database)
    }

    async add(entries: FlowEntry[], flows: FlowSummary[]) {
        const transaction = this.database.transaction(['entries', 'flows'], 'readwrite')
        entries.forEach(entry => transaction.objectStore('entries').add(entry))
        flows.forEach(flow => transaction.objectStore('flows').put(flow))
        await endOf(transaction)
    }

    entries(flowId: string): Promise<FlowEntry[]> {
        return resultOf(this.database.transaction('entries').objectStore('entries').index('flowId').getAll(flowId))
    }

    flows(): Promise<FlowSummary[]> {
        return resultOf(this.database.transaction('flows').objectStore('flows').getAll())
    }

    async deleteBefore(time: number) {
        const transaction = this.database.transaction(['entries', 'flows'], 'readwrite')
        const [entries, flows] = [transaction.objectStore('entries'), transaction.objectStore('flows')]
        const old = await resultOf(flows.index('lastAt').getAllKeys(IDBKeyRange.upperBound(time, true)))
        for (const flowId of old) {
            flows.delete(flowId)
            const cursor = entries.index('flowId').openKeyCursor(IDBKeyRange.only(flowId))
            cursor.onsuccess = () => {
                if (!cursor.result) return
                entries.delete(cursor.result.primaryKey)
                cursor.result.continue()
            }
        }
        await endOf(transaction)
    }
}

/** Opens the store of the browser, or one in memory when that is not possible */
export async function openStore(): Promise<FlowStore> {
    try {
        return await within(DatabaseStore.open(), DATABASE_LIMIT_MS, NO_ANSWER)
    } catch (error) {
        reportProblem(`flows are only kept until the page is closed: ${(error as Error)?.message}`)
        return new MemoryStore()
    }
}
