// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { record } from '../testing/record'
import { FlowScope } from './flows'
import { flush, flushWhenHidden, getFlowEntries, lineOf, listFlows, useStore, write } from './log'
import { collectorUrl, sendLogs } from './sendLogs'
import { DatabaseStore, MemoryStore, openStore } from './storage'
import type { FlowEntry, FlowSummary } from './types'

let databases = 0
const open = () => DatabaseStore.open(`test-${++databases}`)
const entry = (flowId: string, seq: number) => ({ v: 1, app: 'a', event: 'note', ts: seq, seq, flowId }) as FlowEntry
const summary = (flowId: string, lastAt: number) =>
    ({ flowId, name: flowId, app: 'a', startedAt: lastAt, endedAt: null, lastAt, lastUserAt: null, failed: false })

describe('storage', () => {
    let log: ReturnType<typeof record>
    beforeEach(() => { log = record() })
    afterEach(() => {
        log.stop()
        vi.unstubAllGlobals()
    })

    it('should find the entries of a flow in their order, and delete old flows', async () => {
        const store = await open()
        await store.add([entry('a', 1), entry('b', 2), entry('a', 3)], [summary('a', 3), summary('b', 200)])
        expect((await store.entries('a')).map(({ seq }) => seq)).to.deep.equal([1, 3])
        await store.deleteBefore(100)
        expect(await store.entries('a')).to.deep.equal([])
        expect((await store.flows()).map(({ flowId }) => flowId)).to.deep.equal(['b'])
        expect(await store.entries('b')).to.have.length(1)
    })

    it('should write what is waiting when the page is hidden', async () => {
        const store = await open()
        useStore(store)
        const stop = flushWhenHidden()
        const flow = new FlowScope(() => 'hidden').current()
        window.dispatchEvent(new Event('pagehide'))
        await flush()
        expect(await store.entries(flow.id)).to.have.length(1)
        stop()
    })

    it('should list the flow with the latest user action first', async () => {
        const [first, second] = [new FlowScope(() => 'first').current(), new FlowScope(() => 'second').current()]
        write({ event: 'user', flowId: first.id, message: 'button "A"' })
        const flows: FlowSummary[] = await listFlows()
        expect(flows.map(({ name }) => name)).to.include.members(['first', 'second'])
        expect(flows.find(({ flowId }) => flowId === first.id)?.lastUserAt).to.be.a('number')
        expect(await getFlowEntries(second.id)).to.have.length(1)
    })

    it('should send one flow, the same each time', async () => {
        const answer = vi.fn(async (_url: string, _request: { body: string }) => ({ ok: true }))
        vi.stubGlobal('fetch', answer)
        const flow = new FlowScope(() => 'sent').current()
        await sendLogs('http://localhost:4000/', flow.id)
        await sendLogs('http://localhost:4000', flow.id)
        const [[url, { body }], [, again]] = answer.mock.calls
        expect(url).to.equal('http://localhost:4000/api/flows')
        expect(JSON.parse(body)).to.deep.include({ v: 1, app: { app: 'test' } })
        expect(JSON.parse(body).entries).to.have.length(1)
        expect(again.body).to.equal(body)
    })

    it('should tell why a flow was not sent', async () => {
        await expect(sendLogs('ftp://x')).rejects.toThrow('http://')
        await expect(sendLogs('http://localhost:4000', 'unknown')).rejects.toThrow('unknown')
        await expect(sendLogs('http://localhost:4000')).rejects.toThrow('nothing')
        vi.stubGlobal('fetch', async () => ({ ok: false, status: 500 }))
        await expect(sendLogs('http://localhost:4000', new FlowScope(() => 'x').current().id)).rejects.toThrow('500')
        expect(collectorUrl('https://a.b/path/')).to.equal('https://a.b/path/api/flows')
    })

    describe('when the database does not answer', () => {
        const never = () => new Promise<never>(() => { })
        beforeEach(() => { vi.useFakeTimers() })
        afterEach(() => { vi.useRealTimers() })

        it('should go on in memory, with everything of this page load', async () => {
            const store = new MemoryStore()
            useStore(store)
            const flow = new FlowScope(() => 'stuck').current()
            await flush()
            store.add = never
            store.flows = never
            store.entries = never
            write({ event: 'note', flowId: flow.id, message: 'after' })
            const listed = listFlows()
            await vi.advanceTimersByTimeAsync(10_000)
            expect((await listed).map(({ name }) => name)).to.deep.equal(['stuck'])
            const entries = await getFlowEntries(flow.id)
            expect(entries.map(({ event }) => event)).to.deep.equal(['flow-starts', 'note'])
        })

        it('should go on in memory when only reading gets stuck', async () => {
            const store = new MemoryStore()
            useStore(store)
            const flow = new FlowScope(() => 'read').current()
            await flush()
            store.flows = never
            const listed = listFlows()
            await vi.advanceTimersByTimeAsync(10_000)
            expect((await listed).map(({ flowId }) => flowId)).to.deep.equal([flow.id])
        })

        it('should go on in memory when the database never opens', async () => {
            vi.stubGlobal('indexedDB', { open: () => ({}) })
            const opened = openStore()
            await vi.advanceTimersByTimeAsync(10_000)
            expect(await opened).to.be.instanceOf(MemoryStore)
        })

        it('should give up sending when the collector does not answer', async () => {
            vi.stubGlobal('fetch', never)
            const sent = expect(sendLogs('http://localhost:4000', new FlowScope(() => 'x').current().id))
                .rejects.toThrow('did not answer')
            await vi.advanceTimersByTimeAsync(30_000)
            await sent
        })
    })

    it('should also write to the console when that is on, with input and output as an object', () => {
        const info = vi.spyOn(console, 'info').mockImplementation(() => { })
        write({ event: 'note', flowId: 'f1', message: 'silent' })
        expect(info.mock.calls).to.have.length(0)
        log.stop()
        log = record({ console: true })
        write({ event: 'starts', flowId: 'f1', component: 'Form', method: 'save', input: [1] })
        write({ event: 'finished', flowId: 'f1', component: 'Form', method: 'save', durationMs: 2, output: null })
        write({ event: 'opened', flowId: 'f1', component: 'Form' })
        expect(info.mock.calls.map(([line, ...values]) => [String(line).split('): ')[1], ...values])).to.deep.equal([
            ['[Form] [save] starts', { input: [1] }], ['[Form] [save] finished - 2ms', { output: null }],
            ['[Form] opened']
        ])
        info.mockRestore()
    })

    it('should write readable lines', () => {
        const base = { v: 1, app: 'a', ts: 0, seq: 1, flowId: 'f1', component: 'Form', method: 'save' } as const
        expect(lineOf({ ...base, event: 'starts', description: 'saves it' }))
            .to.equal('1970-01-01T00:00:00.000Z (f1): [Form] [save] starts - saves it')
        expect(lineOf({ ...base, event: 'user', method: 'click', message: 'button "Save"' }))
            .to.equal('1970-01-01T00:00:00.000Z (f1): [User] [click] button "Save" in Form')
    })
})
