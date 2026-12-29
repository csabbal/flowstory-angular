import { FlowStoryConfig, FlowStoryOptions } from './types'

const DEFAULTS: FlowStoryConfig = {
    app: 'app',
    enabled: false,
    backends: [],
    privateBackends: [],
    maxLength: 300,
    maskKeys: [],
    console: false,
    keepHours: 24,
    panel: true,
    description: '',
    version: '',
    capabilities: {}
}

let current = DEFAULTS

/**
 * Sets the settings in use. An option that is undefined gets its default.
 * @param {FlowStoryOptions | undefined} options undefined switches the package off
 */
export function configure(options: FlowStoryOptions | undefined): FlowStoryConfig {
    const given = Object.entries(options ?? {}).filter(([, value]) => value !== undefined)
    current = { ...DEFAULTS, ...Object.fromEntries(given) }
    const { maxLength, keepHours } = current
    if (!Number.isInteger(maxLength) || maxLength < 0) current.maxLength = DEFAULTS.maxLength
    if (!(keepHours > 0)) current.keepHours = DEFAULTS.keepHours
    return current
}

/** The settings in use; everything is off before configure */
export const getConfig = (): FlowStoryConfig => current

/** Whether anything is recorded. It is asked at every call, because decorators run before the settings are known. */
export const isEnabled = (): boolean => current.enabled
