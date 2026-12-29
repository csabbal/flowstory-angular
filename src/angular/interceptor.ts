import { HttpHeaders, HttpParams, HttpResponse } from '@angular/common/http'
import type { HttpEvent, HttpInterceptorFn, HttpRequest } from '@angular/common/http'
import { DOCUMENT, inject } from '@angular/core'
import { finalize, tap } from 'rxjs/operators'
import { startCall } from '../core/calls'
import { getConfig, isEnabled } from '../core/config'
import { callerOf } from '../core/context'
import { newId } from '../core/ids'
import { safely } from '../core/safely'

/** @flowstory/node reads these */
const REQUEST_ID = 'FlowStory-Request-Id'
const CALLER_ID = 'FlowStory-Caller-Id'

/** Whether an address may get the IDs: the application itself, and what is in "backends" */
function isBackend(url: URL, base: string): boolean {
    if (url.origin === new URL(base).origin) return true
    return getConfig().backends.some(backend => {
        const { origin, pathname } = new URL(backend, base)
        const path = pathname.replace(/\/+$/, '')
        return url.origin === origin && (url.pathname === path || url.pathname.startsWith(`${path}/`))
    })
}

function queryOf(url: URL): Record<string, string> | undefined {
    const query = Object.fromEntries(url.searchParams)
    return Object.keys(query).length > 0 ? query : undefined
}

function bodyOf(body: unknown): unknown {
    if (body instanceof HttpParams) return Object.fromEntries(body.keys().map(key => [key, body.get(key)]))
    return body ?? undefined
}

function startRequest(request: HttpRequest<unknown>, base: string) {
    const url = new URL(request.urlWithParams, base)
    const known = isBackend(url, base)
    const requestId = newId()
    // what goes to others can be a login, so only what goes to the own backends is recorded
    const input = known ? { query: queryOf(url), body: bodyOf(request.body) } : undefined
    const { call, onEnd } = startCall({
        component: 'HttpClient', componentType: 'client', method: `${request.method} ${url.pathname}`,
        input: input?.query || input?.body !== undefined ? input : undefined,
        data: { requestId, target: url.host }, begins: false
    }, callerOf())
    const headers = (request.headers ?? new HttpHeaders()).set(REQUEST_ID, requestId).set(CALLER_ID, call.callId)
    return { request: known ? request.clone({ headers }) : request, known, onEnd }
}

/** Records every request of HttpClient and gives its IDs to the backend. Put it last, after the login. */
export const flowStoryInterceptor: HttpInterceptorFn = (request, next) => {
    const base = isEnabled() ? inject(DOCUMENT).baseURI : ''
    const started = isEnabled() ? safely(() => startRequest(request, base)) : undefined
    if (!started) return next(request)
    const { known, onEnd } = started
    const onEvent = (event: HttpEvent<unknown>) => {
        if (!(event instanceof HttpResponse)) return
        onEnd({ value: { status: event.status, ...known && event.body !== null && { body: event.body } } })
    }
    return next(started.request).pipe(
        tap({ next: onEvent, error: error => onEnd({ error }) }),
        finalize(() => onEnd({ value: '[Cancelled]' }))
    )
}
