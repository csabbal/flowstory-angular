import '@angular/compiler'
import { BehaviorSubject, Observable, Subject, firstValueFrom, of, repeat, take, tap, throwError } from 'rxjs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { record, wait } from '../testing/record'
import { connectAngularValues } from './carriers'
import { loggedClass, loggedMethod } from './decorators'

connectAngularValues()

@loggedClass({ name: 'Api', layer: 'application', description: 'reads values' })
class Api {
    readonly state = new BehaviorSubject(5)
    subscriptions = 0
    reads = 0
    readonly source = new Observable<number>(subscriber => {
        this.subscriptions++
        subscriber.next(1)
        subscriber.next(2)
        return () => { }
    })
    @loggedMethod() values() { return of(1, 2) }
    @loggedMethod() open() { return this.source }
    @loggedMethod() endless() { return of(1).pipe(tap(() => { this.reads++ }), repeat(1000)) }
    @loggedMethod() fails() { return throwError(() => new Error('no')) }
    @loggedMethod() subject() { return this.state }
    @loggedMethod() inner() { }
    @loggedMethod() listen(source: Subject<number>) { source.subscribe(() => this.inner()) }
    @loggedMethod() static create() { return new Api() }
}

describe('loggedMethod', () => {
    let log: ReturnType<typeof record>
    beforeEach(() => { log = record() })
    afterEach(() => log.stop())

    it('should finish an Observable when it completes, with the last value', async () => {
        const result = new Api().values()
        expect(log.of('finished')).to.have.length(0)
        result.subscribe()
        expect(log.of('finished').map(({ output }) => output)).to.deep.equal([2])
    })

    it('should not subscribe by itself, and finish when nobody listens any more', async () => {
        const api = new Api()
        const result = api.open()
        await wait()
        expect(api.subscriptions).to.equal(0)
        expect(await firstValueFrom(result)).to.equal(1)
        expect(api.subscriptions).to.equal(1)
        expect(log.of('finished').map(({ output }) => output)).to.deep.equal([1])
    })

    it('should stop an endless source as soon as nobody listens', () => {
        const seen: number[] = []
        const api = new Api()
        api.endless().pipe(take(2)).subscribe(value => seen.push(value))
        expect(api.reads).to.equal(2)
        expect(seen).to.deep.equal([1, 1])
        expect(log.of('finished')).to.have.length(1)
    })

    it('should write the error of an Observable and give it on', async () => {
        await expect(firstValueFrom(new Api().fails())).rejects.toThrow('no')
        expect(log.of('failed')).to.have.length(1)
    })

    it('should return a Subject itself', () => {
        const api = new Api()
        expect(api.subject()).to.equal(api.state)
    })

    it('should record static methods, and use what the class says about itself', () => {
        expect(Api.create()).to.be.instanceOf(Api)
        new Api().inner()
        const { component, layer, componentDescription } = log.of('starts')[1]
        expect([component, layer, componentDescription]).to.deep.equal(['Api', 'application', 'reads values'])
        expect(log.of('starts')[0].method).to.equal('create')
    })

    it('should know the call that subscribed', () => {
        const source = new Subject<number>()
        new Api().listen(source)
        source.next(1)
        expect(log.paths()).to.deep.equal(['Api.listen', 'Api.listen > Api.inner'])
    })
})
