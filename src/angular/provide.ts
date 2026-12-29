import { Location } from '@angular/common'
import {
    ApplicationRef, DOCUMENT, DestroyRef, EnvironmentInjector, createComponent, inject, isDevMode,
    makeEnvironmentProviders, provideAppInitializer, provideEnvironmentInitializer, untracked
} from '@angular/core'
import type { EnvironmentProviders } from '@angular/core'
import { EVENT_MANAGER_PLUGINS } from '@angular/platform-browser'
import { configure, getConfig } from '../core/config'
import { useCauses } from '../core/context'
import { useQuietReads } from '../core/describe'
import { page, usePageName } from '../core/flows'
import { flush, flushWhenHidden, getFlowEntries, listFlows } from '../core/log'
import { safely } from '../core/safely'
import { sendLogs } from '../core/sendLogs'
import type { FlowStoryOptions } from '../core/types'
import { connectAngularValues } from './carriers'
import { FlowEventPlugin, PANEL } from './events'
import { followNavigation } from './navigation'
import { FlowPanel } from './panel'
import { causeOfRunning, followSignals } from './signals'

let isConnected = false

/** Connects the core with Angular; once, even when several applications run on a page */
function connect(): void {
    if (isConnected) return
    isConnected = true
    connectAngularValues()
    useCauses(causeOfRunning)
    useQuietReads(untracked)
}

/** Removes query and fragment, which often have what the user typed */
const withoutQuery = (path: string) => path.split(/[?#]/)[0] || '/'

function start(): void {
    const location = inject(Location)
    const view = inject(DOCUMENT).defaultView as (Window & { flowstory?: object }) | null
    usePageName(() => `page ${withoutQuery(location.path())}`)
    const stops = [followSignals(), flushWhenHidden()]
    safely(followNavigation)
    if (view) view.flowstory = { sendLogs, listFlows, getFlowEntries }
    inject(DestroyRef).onDestroy(() => {
        page.end()
        stops.forEach(stop => stop())
        void flush()
    })
}

function showPanel(): void {
    const application = inject(ApplicationRef)
    const environmentInjector = inject(EnvironmentInjector)
    const { body, defaultView } = inject(DOCUMENT)
    // after the first render, so that a problem here can not stop the start of the application
    defaultView?.setTimeout(() => safely(() => {
        if (application.destroyed) return
        const hostElement = body.appendChild(body.ownerDocument.createElement(PANEL))
        const panel = createComponent(FlowPanel, { environmentInjector, hostElement })
        application.attachView(panel.hostView)
        application.onDestroy(() => hostElement.remove())
    }))
}

/**
 * Switches FlowStory on; belongs to the providers of the application
 * @param {FlowStoryOptions} options
 */
export function provideFlowStory(options: FlowStoryOptions): EnvironmentProviders {
    const isBrowser = typeof window !== 'undefined' && typeof document !== 'undefined'
    configure({ ...options, enabled: isBrowser && (options.enabled ?? isDevMode()) })
    if (!getConfig().enabled) return makeEnvironmentProviders([])
    connect()
    return makeEnvironmentProviders([
        { provide: EVENT_MANAGER_PLUGINS, useClass: FlowEventPlugin, multi: true },
        provideEnvironmentInitializer(() => safely(start)),
        ...getConfig().panel ? [provideAppInitializer(() => void safely(showPanel))] : []
    ])
}
