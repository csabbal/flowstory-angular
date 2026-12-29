import { flowsSinceStart, listFlows, onEntry } from './log'
import { currentVisit } from './visit'

/** What happens in this time is sent together */
const SEND_AFTER_MS = 1500
const TRY_AGAIN_MS = 10_000

interface AutoSendOptions {
    send: (flowId: string) => Promise<void>
    /** Called once when sending fails, and with undefined when it works again */
    onProblem: (error: Error | undefined) => void
}

/**
 * Sends every flow shortly after something was added to it. While the collector does not answer, the flows wait.
 * @returns a function that stops it
 */
export function sendAutomatically({ send, onProblem }: AutoSendOptions): () => void {
    const waiting = new Set<string>(flowsSinceStart().map(({ flowId }) => flowId))
    let timer: ReturnType<typeof setTimeout> | undefined
    let isStopped = false, hasProblem = false

    const plan = (delay: number) => {
        if (!isStopped && waiting.size > 0) timer ??= setTimeout(() => void sendAll(), delay)
    }
    const sendAll = async () => {
        let isFailed = false
        for (const flowId of [...waiting]) {
            // what is written while it is sent must be sent again
            waiting.delete(flowId)
            try {
                await send(flowId)
                if (hasProblem) onProblem(undefined)
                hasProblem = false
            } catch (error) {
                waiting.add(flowId)
                isFailed = true
                if (!hasProblem) onProblem(error as Error)
                hasProblem = true
                break
            }
        }
        timer = undefined
        plan(isFailed ? TRY_AGAIN_MS : SEND_AFTER_MS)
    }

    const stopListening = onEntry(({ flowId }) => {
        waiting.add(flowId)
        plan(SEND_AFTER_MS)
    })
    // the last moments before a reload, or before a login on another page, could not be sent there
    const visit = currentVisit()
    listFlows().then(flows => {
        flows.filter(({ visitId }) => visitId === visit).forEach(({ flowId }) => waiting.add(flowId))
        plan(SEND_AFTER_MS)
    }).catch(onProblem)
    return () => {
        isStopped = true
        stopListening()
        clearTimeout(timer)
    }
}
