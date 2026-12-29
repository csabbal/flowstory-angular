import { newId } from './ids'

const KEY = 'flowstory-visit'
/** After such a pause the user begins something new */
const PAUSE_MS = 30 * 60_000

let inMemory: { id: string, at: number } | undefined

function readVisit(): typeof inMemory {
    try {
        const { id, at } = JSON.parse(sessionStorage.getItem(KEY) ?? '{}')
        return typeof id === 'string' && typeof at === 'number' ? { id, at } : inMemory
    } catch {
        return inMemory
    }
}

/**
 * The ID of everything the user does in this tab without a long pause, also after a reload or a login on another page
 * @returns {string}
 */
export function currentVisit(): string {
    const visit = readVisit()
    const at = Date.now()
    inMemory = { id: visit && at - visit.at < PAUSE_MS ? visit.id : newId(), at }
    try {
        sessionStorage.setItem(KEY, JSON.stringify(inMemory))
    } catch { /* without the storage, a visit ends with the page */ }
    return inMemory.id
}
