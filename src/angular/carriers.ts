import { HttpClient } from '@angular/common/http'
import { EventEmitter, OutputEmitterRef } from '@angular/core'
import { Observable, Subscriber } from 'rxjs'
import { finalize, tap } from 'rxjs/operators'
import { useResults } from '../core/calls'
import type { End } from '../core/calls'
import { addCarrier, callIn, useCarriedResults } from '../core/carry'
import { runIn } from '../core/context'
import type { Call } from '../core/context'
import { FlowLogger } from './logger'
import { isResource, isService } from './internals'
import { isWritable } from './signals'

/** Something like a Subject has methods of its own and must stay the same object */
const isPlainObservable = (value: unknown): value is Observable<unknown> =>
    value instanceof Observable && Object.getPrototypeOf(value) === Observable.prototype

/** The same Observable, but everything it does has the call as its cause */
function observableIn(source: Observable<unknown>, call: Call): Observable<unknown> {
    return new Observable(subscriber => {
        const inner = new Subscriber<unknown>({
            next: value => runIn(call, () => subscriber.next(value)),
            error: (error: unknown) => runIn(call, () => subscriber.error(error)),
            complete: () => runIn(call, () => subscriber.complete())
        })
        // before subscribing: a source that never pauses must see at once that nobody listens any more
        subscriber.add(inner)
        runIn(call, () => source.subscribe(inner))
    })
}

/** Ends the call when the Observable completes, fails, or when nobody listens any more */
function watchObservable(source: Observable<unknown>, onEnd: (end: End) => void): Observable<unknown> {
    return new Observable(subscriber => {
        let last: unknown
        return source.pipe(
            tap({ next: value => { last = value }, error: error => onEnd({ error }) }),
            finalize(() => onEnd({ value: last }))
        ).subscribe(subscriber)
    })
}

function carryAngularValue(value: any, call: Call): unknown {
    if (isWritable(value)) return callSetters(value, call)
    if (typeof value !== 'object') return undefined
    if (isPlainObservable(value)) return observableIn(value, call)
    const canRunIn = value instanceof OutputEmitterRef || value instanceof EventEmitter || value instanceof HttpClient
        || value instanceof FlowLogger || isResource(value) || isService(value)
    return canRunIn ? callIn(value, call) : undefined
}

/** Only set and update of a signal are changed; reading it stays the same */
function callSetters(signal: object, call: Call): object {
    return new Proxy(signal, {
        get(target, key) {
            const value = Reflect.get(target, key, target)
            if (key !== 'set' && key !== 'update') return value
            return (...args: unknown[]) => runIn(call, () => value.apply(target, args))
        }
    })
}

/** Teaches the core about signals, outputs, requests and Observables */
export function connectAngularValues(): void {
    addCarrier(carryAngularValue)
    useCarriedResults((result, call) => isPlainObservable(result) ? observableIn(result, call) : result)
    useResults((result, call, onEnd) =>
        isPlainObservable(result) ? observableIn(watchObservable(result, onEnd), call) : undefined)
}
