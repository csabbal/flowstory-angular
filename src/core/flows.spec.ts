// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { record } from '../testing/record'
import { FlowScope, likelyScope, page } from './flows'
import { currentVisit } from './visit'

describe('a place inside another one', () => {
    let log: ReturnType<typeof record>
    let outer: FlowScope, inner: FlowScope
    beforeEach(() => {
        log = record()
        outer = new FlowScope(() => 'read')
        inner = new FlowScope(() => 'reply', { outer })
    })
    afterEach(() => {
        inner.close()
        outer.close()
        log.stop()
    })

    it('should use the outer flow until the user does something in it, and again afterwards', () => {
        const reading = outer.current()
        expect(inner.current()).to.equal(reading)
        expect(inner.last()).to.equal(reading)
        const reply = inner.begin()
        expect(reply.name).to.equal('reply')
        expect(inner.current()).to.equal(reply)
        inner.end()
        expect(inner.current()).to.equal(reading)
        expect(inner.begin()).to.not.equal(reply)
        expect(log.of('flow-starts').map(({ openedBy }) => openedBy)).to.deep.equal([undefined, reading.id, reading.id])
    })

    it('should give what has no known cause to the outer one', () => {
        expect(likelyScope()).to.equal(outer)
        inner.begin()
        expect(likelyScope()).to.equal(outer)
        const other = new FlowScope(() => 'other')
        expect(likelyScope()).to.equal(page)
        other.close()
    })

    it('should give all flows the same visit, until a long pause', () => {
        vi.useFakeTimers()
        const visit = currentVisit()
        outer.begin()
        expect(log.of('flow-starts')[0].visitId).to.equal(visit)
        vi.advanceTimersByTime(29 * 60_000)
        expect(currentVisit()).to.equal(visit)
        vi.advanceTimersByTime(31 * 60_000)
        expect(currentVisit()).to.not.equal(visit)
        vi.useRealTimers()
    })
})
