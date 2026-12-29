import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { record, wait } from '../testing/record'
import { trackCall, traced } from './calls'
import { carriedBy, carry, hasPrivateFields, markLogged, originalOf } from './carry'
import { FlowScope } from './flows'
import { onEntry } from './log'

/** What @loggedMethod does, without Angular */
function logged(scope?: () => FlowScope, endsFlow = false) {
    return (prototype: any, method: string, descriptor: PropertyDescriptor) => {
        const { value } = descriptor
        markLogged(prototype)
        descriptor.value = function (...args: unknown[]) {
            return trackCall(self => ({
                component: self.constructor.name, componentType: 'service', method, scope: scope?.(), endsFlow
            }), value, this, args)
        }
    }
}

let place: FlowScope
const inPlace = () => place

class Store {
    @logged() async save(id: number) {
        await wait(5)
        return this.done(id)
    }
    @logged() done(id: number) { return id }
}

class PrivateStore {
    #saved = 0
    @logged() async save(id: number) {
        await wait(1)
        this.#saved += id
        return this.#saved
    }
}

class Form {
    readonly store = new Store()
    readonly hidden = new PrivateStore()
    count = 0
    @logged(inPlace) async all(id: number) {
        await wait(id)
        await this.store.save(id)
        await this.hidden.save(id)
        await Promise.all([this.store.save(id), this.store.save(id)])
        setTimeout(() => this.timer(id), 1)
        this.count++
        return this
    }
    @logged(inPlace) timer(_id: number) { }
    @logged(inPlace) self() { return this }
    @logged(inPlace, true) send(fails: boolean) { if (fails) throw new RangeError('no') }
    @logged(inPlace) async later() { throw new RangeError('later') }
}

describe('calls', () => {
    let log: ReturnType<typeof record>
    beforeEach(() => {
        log = record()
        place = new FlowScope(() => 'use case')
    })
    afterEach(() => {
        place.close()
        log.stop()
    })

    it('should keep overlapping calls apart, after await, in Promise.all and in timers', async () => {
        const form = new Form()
        await Promise.all([1, 2, 3].map(id => form.all(id)))
        await wait(10)
        expect(form.count).to.equal(3)
        const starts = log.of('starts')
        for (const root of starts.filter(({ method }) => method === 'all')) {
            const id = (root.input as number[])[0]
            const direct = starts.filter(({ callerId }) => callerId === root.callId)
            const found = direct.map(({ component, method, input }) => [component, method, (input as number[])[0]])
            expect(found).to.deep.equal([
                ['Store', 'save', id], ['PrivateStore', 'save', id], ['Store', 'save', id], ['Store', 'save', id],
                ['Form', 'timer', id]
            ])
        }
        expect(log.paths().filter(path => path === 'Form.all > Store.save > Store.done')).to.have.length(9)
        expect(log.entries.some(({ assumed }) => assumed)).to.equal(false)
    })

    it('should return the same values, also "this"', async () => {
        const form = new Form()
        expect(form.self()).to.equal(form)
        expect(originalOf(await form.all(1))).to.equal(form)
        expect(await form.store.save(4)).to.equal(4)
        expect(await form.hidden.save(4)).to.equal(5)
    })

    it('should write errors and throw the same ones', async () => {
        const form = new Form()
        expect(() => form.send(true)).to.throw(RangeError, 'no')
        await expect(form.later()).rejects.toThrow('later')
        expect(log.of('failed').map(({ error }) => error))
            .to.deep.equal([{ name: 'RangeError', message: 'no' }, { name: 'RangeError', message: 'later' }])
    })

    it('should end the flow only after success, and begin the next one with the next call', () => {
        const form = new Form()
        expect(() => form.send(true)).to.throw('no')
        form.send(false)
        form.self()
        const flows = log.of('flow-starts')
        expect(flows.map(({ message }) => message)).to.deep.equal(['use case', 'use case'])
        expect(log.of('starts').map(({ flowId }) => flows.findIndex(flow => flow.flowId === flowId)))
            .to.deep.equal([0, 0, 1])
        expect(log.of('flow-ends')).to.have.length(1)
    })

    it('should keep what only follows in the last flow', () => {
        place.current()
        place.end()
        expect(place.last().ended).to.equal(true)
        place.close()
        expect(place.current().ended).to.equal(true)
        expect(log.of('flow-starts')).to.have.length(1)
    })

    it('should not let an unknown cause begin a flow in a place that has ended its flow', () => {
        const calculate = traced('prices.calculate', (count: number) => count * 2)
        place.current()
        expect(calculate(2)).to.equal(4)
        place.end()
        calculate(3)
        const [first, second] = log.of('starts')
        expect([first.component, first.method, first.assumed]).to.deep.equal(['prices', 'calculate', true])
        expect(first.flowId).to.equal(place.latest!.id)
        expect(second.flowId).to.not.equal(place.latest!.id)
    })

    it('should call the original directly when it is off', () => {
        log.stop()
        const form = new Form()
        form.send(false)
        expect(log.entries).to.deep.equal([])
        expect(carriedBy(form.self())).to.equal(undefined)
    })

    it('should not be stopped by an error while writing', () => {
        const stop = onEntry(() => { throw new Error('broken listener') })
        expect(new Form().store.done(3)).to.equal(3)
        stop()
    })

    it('should find private fields, also in base classes', () => {
        class Child extends PrivateStore { }
        expect(hasPrivateFields(Child)).to.equal(true)
        expect(hasPrivateFields(Form)).to.equal(false)
    })

    it('should write through a carrying object to the original', () => {
        const form = new Form()
        const carrying = carry(form, { flow: place.current(), callId: 'c', event: 1, component: 'x', method: 'y' })
        carrying.count = 7
        expect(form.count).to.equal(7)
        expect(carriedBy(carrying)?.callId).to.equal('c')
        expect(carrying.constructor).to.equal(Form)
        expect(carrying instanceof Form).to.equal(true)
    })
})
