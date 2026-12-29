import { Call, runIn } from './context'

const CALL = Symbol('flowstory call')
const ORIGINAL = Symbol('flowstory original')

/** Finds the way in which a value takes a call along; undefined when it is not its kind of value */
type Carrier = (value: any, call: Call) => unknown

const carriers: Carrier[] = []
let carryResult: Carrier = result => result
const withLoggedMethods = new WeakSet<object>()
const privateFields = new WeakMap<object, boolean>()

/** Private fields of the language, also in the forms to which build tools turn them */
const PRIVATE_FIELD = /[\w$)\]]\??\.#[\w$]|#[\w$]+ in |__private(Get|Set|Method|Add)|_class_private/

/**
 * Adds a kind of value that can take a call along
 * @param {Function} carrier
 */
export function addCarrier(carrier: Carrier): void {
    carriers.push(carrier)
}

/**
 * Sets how the result of a method takes the call along, for one that runs later such as an Observable
 * @param {Function} carrier
 */
export function useCarriedResults(carrier: Carrier): void {
    carryResult = carrier
}

/** Remembers that the objects of a class have logged methods */
export function markLogged(prototype: object): void {
    withLoggedMethods.add(prototype)
}

/** The object itself, without the call it carries */
export const originalOf = <T>(value: T): T => (value as any)?.[ORIGINAL] ?? value

/** The call that an object carries */
export const carriedBy = (value: unknown): Call | undefined => (value as any)?.[CALL]

function hasLoggedMethods(value: object): boolean {
    for (let proto = Object.getPrototypeOf(value); proto; proto = Object.getPrototypeOf(proto)) {
        if (withLoggedMethods.has(proto)) return true
    }
    return false
}

/** Whether a class or one of its base classes has private fields (#name), which can not be read through a proxy */
export function hasPrivateFields(type: unknown): boolean {
    if (typeof type !== 'function' || type === Function.prototype) return false
    const known = privateFields.get(type)
    if (known !== undefined) return known
    const found = PRIVATE_FIELD.test(Function.prototype.toString.call(type))
        || hasPrivateFields(Object.getPrototypeOf(type))
    privateFields.set(type, found)
    return found
}

/** Whether a proxy is allowed to give another value for a property */
function isFixed(target: object, key: PropertyKey): boolean {
    const own = Reflect.getOwnPropertyDescriptor(target, key)
    return own?.configurable === false && !own.writable
}

/**
 * The same object, which also knows a call. Everything that is reached through it takes the call along, so a
 * method still knows it after an await.
 * @param {object} object
 * @param {Call} call
 */
export function carry<T extends object>(object: T, call: Call): T {
    const target = originalOf(object)
    const given = new WeakMap<object, unknown>()
    const give = (value: any) => {
        if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return value
        if (!given.has(value)) given.set(value, carryValue(value, call))
        return given.get(value)
    }
    return new Proxy(target, {
        get(_, key) {
            if (key === CALL) return call
            if (key === ORIGINAL) return target
            const value = Reflect.get(target, key, target)
            return key === 'constructor' || isFixed(target, key) ? value : give(value)
        },
        set: (_, key, value) => Reflect.set(target, key, originalOf(value), target)
    })
}

function carryValue(value: any, call: Call): unknown {
    if (typeof value === 'object' && hasLoggedMethods(value)) {
        return hasPrivateFields(value.constructor) ? callIn(value, call) : carry(value, call)
    }
    return carryOther(value, call) ?? value
}

function carryOther(value: unknown, call: Call): unknown {
    for (const carrier of carriers) {
        const carried = carrier(value, call)
        if (carried !== undefined) return carried
    }
    return undefined
}

/**
 * An object whose methods run on the object itself, but with a call as the current one. Safe for any class.
 * @param {object} object
 * @param {Call} call
 */
export function callIn<T extends object>(object: T, call: Call): T {
    return new Proxy(object, {
        get(target, key) {
            if (key === ORIGINAL) return target
            const value = Reflect.get(target, key, target)
            if (typeof value !== 'function' || key === 'constructor' || isFixed(target, key)) return value
            return carryOther(value, call) ?? new Proxy(value, {
                apply: (fn, _, args) =>
                    carryResult(runIn(call, () => Reflect.apply(fn, target, args.map(originalOf))), call)
            })
        },
        set: (target, key, value) => Reflect.set(target, key, originalOf(value), target)
    })
}
