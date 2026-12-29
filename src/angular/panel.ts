import {
    ChangeDetectionStrategy, Component, DestroyRef, ViewEncapsulation, computed, inject, signal
} from '@angular/core'
import { sendAutomatically } from '../core/autoSend'
import { flowsSinceStart, onEntry } from '../core/log'
import { reportProblem } from '../core/safely'
import { collectorUrl, sendLogs } from '../core/sendLogs'
import { PANEL } from './events'

const SETTINGS = 'flowstory'
const MESSAGE_MS = 4000

interface Settings {
    collector: string
    sendsAlways: boolean
}

function readSettings(): Settings {
    try {
        const { collector, sendsAlways } = JSON.parse(localStorage.getItem(SETTINGS) ?? '{}')
        return { collector: typeof collector === 'string' ? collector : '', sendsAlways: sendsAlways === true }
    } catch {
        return { collector: '', sendsAlways: false }
    }
}

function saveSettings(settings: Settings): void {
    try {
        localStorage.setItem(SETTINGS, JSON.stringify(settings))
    } catch (error) {
        reportProblem(error)
    }
}

const nameOf = (id: string) => flowsSinceStart().find(({ flowId }) => flowId === id)?.name ?? id

/** The button in the corner that sends the last flow to the collector */
@Component({
    selector: PANEL,
    changeDetection: ChangeDetectionStrategy.OnPush,
    encapsulation: ViewEncapsulation.ShadowDom,
    template: `
        @if (isOpen()) {
            <form (submit)="save($event, address.value, always.checked)">
                <label>Address of the FlowStory collector
                    <input #address type="url" [value]="settings().collector" placeholder="http://localhost:4000">
                </label>
                <label class="line">
                    <input #always type="checkbox" [checked]="settings().sendsAlways"> Send everything automatically
                </label>
                <button type="submit">Save and send</button>
            </form>
        }
        @if (message(); as text) { <p role="status">{{ text }}</p> }
        <div>
            <button type="button" class="send" [disabled]="isSending() || !flow()" (click)="send()">
                {{ label() }}
            </button>
            <button type="button" class="settings" aria-label="Address of the collector" (click)="toggle()">
                &#9881;
            </button>
        </div>
    `,
    styles: `
        :host { all: initial; position: fixed; right: 12px; bottom: 12px; z-index: 2147483000; max-width: 320px;
            font: 13px/1.4 system-ui, sans-serif; color: #1c2430; }
        div { display: flex; justify-content: flex-end; gap: 1px; }
        button { font: inherit; color: #fff; background: #1c2430; border: 0; padding: 7px 11px; cursor: pointer; }
        button:disabled { color: #b8c0cc; cursor: default; }
        button:focus-visible, input:focus-visible { outline: 2px solid #3b82f6; outline-offset: 1px; }
        .send { border-radius: 6px 0 0 6px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .settings { border-radius: 0 6px 6px 0; }
        form, p { margin: 0 0 6px; padding: 10px; background: #fff; border: 1px solid #c5ccd6; border-radius: 6px; }
        form { display: grid; gap: 8px; }
        form button { border-radius: 6px; }
        label { display: grid; gap: 4px; }
        .line { display: flex; align-items: center; }
        input[type=url] { font: inherit; padding: 5px 7px; border: 1px solid #8b95a3; border-radius: 4px; }
    `
})
export class FlowPanel {
    protected readonly settings = signal(readSettings())
    protected readonly isOpen = signal(false)
    protected readonly isSending = signal(false)
    protected readonly message = signal('')
    /** The flow in which the user did something last, or the first one until then */
    protected readonly flow = signal<{ id: string, name: string } | undefined>(undefined)
    protected readonly label = computed(() =>
        this.isSending() ? 'Sending...' : this.flow() ? `Send: ${this.flow()!.name}` : 'Nothing recorded yet')

    private stopSending = () => { }
    private readonly timers = new Set<ReturnType<typeof setTimeout>>()

    constructor() {
        const latest = flowsSinceStart().at(-1)
        if (latest) this.show(latest.flowId)
        const stop = onEntry(({ event, flowId }) => {
            if (event === 'user' || (event === 'flow-starts' && !this.flow())) this.show(flowId)
        })
        this.startSending()
        inject(DestroyRef).onDestroy(() => {
            stop()
            this.stopSending()
            this.timers.forEach(clearTimeout)
        })
    }

    protected toggle(): void {
        this.isOpen.update(isOpen => !isOpen)
    }

    protected async save(event: Event, address: string, sendsAlways: boolean): Promise<void> {
        event.preventDefault()
        const collector = address.trim()
        try {
            collectorUrl(collector)
        } catch {
            this.say('This is not a web address. Example: http://localhost:4000')
            return
        }
        this.settings.set({ collector, sendsAlways })
        saveSettings(this.settings())
        this.startSending()
        this.isOpen.set(false)
        await this.send()
    }

    protected async send(): Promise<void> {
        const flow = this.flow()
        if (!this.settings().collector) {
            this.isOpen.set(true)
        } else if (flow) {
            await this.sendFlow(flow.id)
        }
    }

    private startSending(): void {
        this.stopSending()
        const { collector, sendsAlways } = this.settings()
        this.stopSending = !collector || !sendsAlways ? () => { } : sendAutomatically({
            send: flowId => sendLogs(collector, flowId),
            onProblem: error => this.say(error ? `FlowStory at ${collector} does not answer. It is tried again.`
                : `FlowStory at ${collector} answers again.`)
        })
    }

    private async sendFlow(flowId: string): Promise<void> {
        this.isSending.set(true)
        try {
            await sendLogs(this.settings().collector, flowId)
            this.say(`Sent: ${nameOf(flowId)}`)
        } catch (error) {
            this.isOpen.set(true)
            this.say(`Not sent to ${this.settings().collector}: ${(error as Error).message}`)
        } finally {
            this.isSending.set(false)
        }
    }

    /** An entry can be written while Angular reads signals, when none may be changed */
    private show(flowId: string): void {
        if (this.flow()?.id === flowId) return
        this.later(() => this.flow.set({ id: flowId, name: nameOf(flowId) }), 0)
    }

    private say(message: string): void {
        this.message.set(message)
        this.later(() => { if (this.message() === message) this.message.set('') }, MESSAGE_MS)
    }

    private later(step: () => void, delay: number): void {
        const timer = setTimeout(() => {
            this.timers.delete(timer)
            step()
        }, delay)
        this.timers.add(timer)
    }
}
