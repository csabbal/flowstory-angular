import { getConfig } from './config'
import { getFlowEntries, listFlows } from './log'
import { FlowLog } from './types'
import { within } from './within'

/** The path of the collector that takes flows */
export const COLLECTOR_PATH = '/api/flows'
const COLLECTOR_LIMIT_MS = 10_000

/**
 * The full address to which flows are sent
 * @param {string} collector such as http://localhost:4400
 */
export function collectorUrl(collector: string): string {
    const url = new URL(collector)
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('the address must start with http:// or https://')
    return url.origin + url.pathname.replace(/\/+$/, '') + COLLECTOR_PATH
}

/**
 * Sends a flow to the collector. Sending it again replaces it there.
 * @param {string} collector the address of the collector, such as http://localhost:4400
 * @param {string | undefined} flowId without it, the flow in which the user did something last
 */
export async function sendLogs(collector: string, flowId?: string): Promise<void> {
    const url = collectorUrl(collector)
    const flows = await listFlows()
    const flow = flowId === undefined ? flows[0] : flows.find(stored => stored.flowId === flowId)
    if (!flow) throw new Error(flowId === undefined ? 'nothing is recorded yet' : `there is no flow ${flowId}`)

    const { app, description, version, capabilities } = getConfig()
    const log: FlowLog = {
        v: 1,
        app: {
            app, ...description && { description }, ...version && { version },
            ...Object.keys(capabilities).length > 0 && { capabilities }
        },
        flow,
        entries: await getFlowEntries(flow.flowId)
    }
    const response = await within(fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(log)
    }), COLLECTOR_LIMIT_MS, 'the collector did not answer')
    if (!response.ok) throw new Error(`the collector answered with ${response.status}`)
}
