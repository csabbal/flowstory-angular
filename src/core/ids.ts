/**
 * Creates an ID for a flow, a request or a call, in the form that @flowstory/node uses
 * @returns {string} 12 lower-case hex characters
 */
export function newId(): string {
    return Array.from(crypto.getRandomValues(new Uint8Array(6)), byte => byte.toString(16).padStart(2, '0')).join('')
}
