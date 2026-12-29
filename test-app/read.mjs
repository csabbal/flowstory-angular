/** The flows that this page recorded, each with its entries. Other pages use the same database. */
export async function flowsOf(page) {
    return page.evaluate(async () => {
        const { listFlows, getFlowEntries } = window.flowstory
        const since = performance.timeOrigin
        const flows = (await listFlows()).filter(flow => flow.startedAt >= since - 1)
            .sort((a, b) => a.startedAt - b.startedAt)
        return Promise.all(flows.map(async flow => ({ ...flow, entries: await getFlowEntries(flow.flowId) })))
    })
}

const nameOf = ({ component, method, event }) => event === 'opened' || event === 'closed'
    ? `${component} ${event}` : `${event === 'user' ? 'user:' : event === 'changed' ? 'changed:' : ''}${component}.${method}`

/** The names of all callers of an entry, from the first one: "user:Form.click > Form.save > HttpClient.POST /api" */
export function pathOf(entries, entry) {
    const caller = entry.callerId && entries.find(({ callId, event }) =>
        callId === entry.callerId && (event === 'starts' || event === 'user'))
    return (caller ? `${pathOf(entries, caller)} > ` : entry.callerId ? 'LOST > ' : '') + nameOf(entry)
}

/** The same across the flows of a visit: a click on a link is in the flow before */
export const visitPathsOf = flows => pathsOf({ entries: flows.flatMap(({ entries }) => entries) })

/** The path of every call, with "?" when it is only assumed */
export const pathsOf = ({ entries }) => entries
    .filter(({ event }) => ['starts', 'opened', 'closed', 'changed', 'user'].includes(event))
    .map(entry => pathOf(entries, entry) + (entry.assumed ? ' ?' : ''))

export function print(flows) {
    for (const flow of flows) {
        console.log(`\n  ${flow.name} (${flow.flowId}${flow.endedAt ? '' : ', open'})`)
        flow.entries.forEach((entry, i) => {
            if (!['starts', 'user', 'changed', 'opened', 'closed'].includes(entry.event)) return
            const end = flow.entries.find(({ callId, event }) =>
                callId === entry.callId && ['finished', 'failed'].includes(event))
            const values = [entry.message, entry.input && JSON.stringify(entry.input), end && `${end.event} ${end.durationMs}ms`,
                end?.output !== undefined && JSON.stringify(end.output), end?.error?.message]
            console.log(`    ${pathOf(flow.entries, entry)}${entry.assumed ? ' ?' : ''}  ${values.filter(Boolean).join('  ')}`)
        })
    }
}
