// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { record } from '../testing/record'
import { sendAutomatically } from './autoSend'
import { FlowScope } from './flows'
import { write } from './log'

describe('sendAutomatically', () => {
    let log: ReturnType<typeof record>, scope: FlowScope, stop: () => void
    const send = vi.fn<(flowId: string) => Promise<void>>(), onProblem = vi.fn()
    const add = () => write({ event: 'note', flowId: scope.begin().id, message: 'x' })

    beforeEach(() => {
        vi.useFakeTimers()
        send.mockReset().mockResolvedValue()
        onProblem.mockReset()
        log = record()
        scope = new FlowScope(() => 'a')
    })
    afterEach(() => {
        stop()
        scope.close()
        log.stop()
        vi.useRealTimers()
    })

    it('should send a flow while it is open, once for all that happens in a short time', async () => {
        stop = sendAutomatically({ send, onProblem })
        add()
        add()
        await vi.advanceTimersByTimeAsync(1600)
        expect(send.mock.calls).to.deep.equal([[scope.begin().id]])
        await vi.advanceTimersByTimeAsync(60_000)
        expect(send).toHaveBeenCalledTimes(1)
        add()
        await vi.advanceTimersByTimeAsync(1600)
        expect(send).toHaveBeenCalledTimes(2)
    })

    it('should send what happened before it was switched on', async () => {
        add()
        stop = sendAutomatically({ send, onProblem })
        await vi.advanceTimersByTimeAsync(1600)
        expect(send).toHaveBeenCalledTimes(1)
    })

    it('should try again until the collector answers, and tell about the problem once', async () => {
        send.mockRejectedValue(new Error('gone'))
        stop = sendAutomatically({ send, onProblem })
        add()
        await vi.advanceTimersByTimeAsync(25_000)
        expect(send).toHaveBeenCalledTimes(3)
        expect(onProblem).toHaveBeenCalledTimes(1)
        send.mockResolvedValue()
        await vi.advanceTimersByTimeAsync(10_000)
        expect(onProblem.mock.lastCall).to.deep.equal([undefined])
        await vi.advanceTimersByTimeAsync(60_000)
        expect(send).toHaveBeenCalledTimes(4)
    })
})
