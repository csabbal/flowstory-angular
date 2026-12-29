import { ApplicationRef, DestroyRef, inject } from '@angular/core'
import {
    NavigationCancel, NavigationCancellationCode, NavigationEnd, NavigationError, NavigationStart, ROUTES, Router
} from '@angular/router'
import { callerOf, openingCall, setOpening } from '../core/context'
import type { Call } from '../core/context'
import { safely } from '../core/safely'

/** A page that never comes to rest, for example because it asks the server all the time, has opened by then */
const OPENING_LIMIT_MS = 10_000

/** Remembers which call opens a page, until the page has loaded */
export function followNavigation(): void {
    // without routes there is nothing to follow, and asking for the router would create it
    if (!inject(ROUTES, { optional: true })) return
    const application = inject(ApplicationRef)
    const forget = (call: Call | undefined) => { if (openingCall() === call) setOpening(undefined) }
    let isRedirect = false
    const subscription = inject(Router).events.subscribe(event => safely(() => {
        if (event instanceof NavigationStart) {
            const cause = callerOf() ?? (isRedirect ? openingCall() : undefined)
            isRedirect = false
            setOpening(cause)
            if (cause) setTimeout(() => forget(cause), OPENING_LIMIT_MS)
        } else if (event instanceof NavigationCancel) {
            isRedirect = event.code === NavigationCancellationCode.Redirect
            const goesOn = isRedirect || event.code === NavigationCancellationCode.SupersededByNewNavigation
            if (!goesOn) setOpening(undefined)
        } else if (event instanceof NavigationError) {
            setOpening(undefined)
        } else if (event instanceof NavigationEnd) {
            const cause = openingCall()
            // the first loads of the new components start after this event
            setTimeout(() => void application.whenStable().then(() => forget(cause)))
        }
    }))
    inject(DestroyRef).onDestroy(() => subscription.unsubscribe())
}
