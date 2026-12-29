// @vitest-environment jsdom
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { configure } from './config'
import { describe as describeText, describeError, describeValue, maskText } from './describe'
import type { FlowStoryOptions } from './types'

const use = (options: Partial<FlowStoryOptions> = {}) => configure({ app: 'a', ...options })
const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U'

describe('describe', () => {
    beforeEach(() => use())
    afterAll(() => { configure(undefined) })

    describe('masking', () => {
        it('should mask values by their key, also in nested objects', () => {
            const value = { password: 'x', accessToken: 'y', 'x-api-key': 'z', name: 'n',
                in: { Set_Cookie: 'c', a: 1 } }
            expect(describeValue(value)).to.deep.equal({
                password: '[REDACTED]', accessToken: '[REDACTED]', 'x-api-key': '[REDACTED]', name: 'n',
                in: { Set_Cookie: '[REDACTED]', a: 1 }
            })
        })

        it('should mask the keys of maskKeys', () => {
            use({ maskKeys: ['email'] })
            expect(describeValue({ email: 'a@b.c' })).to.deep.equal({ email: '[REDACTED]' })
        })

        it('should mask bearer values, tokens and query parameters inside text', () => {
            expect(maskText('Bearer abc')).to.equal('[REDACTED]')
            expect(maskText(`token ${jwt} was used`)).to.equal('token [REDACTED] was used')
            expect(maskText('/cb?code=1&access_token=abc')).to.equal('/cb?code=1&access_token=[REDACTED]')
            expect(maskText('/cb?access_token=abc&code=1#x')).to.equal('/cb?access_token=[REDACTED]&code=1#x')
        })

        it('should mask user and password of a connection string', () => {
            expect(maskText('at mongodb://u:secretpw@h:1/db')).to.equal('at mongodb://[REDACTED]@h:1/db')
        })

        it('should mask a token behind other words', () => {
            expect(maskText(`key-${jwt} api.host.${jwt}.`)).to.equal('key-[REDACTED] api.host.[REDACTED]')
            expect(maskText('see a.b.c and keyJ.x')).to.equal('see a.b.c and keyJ.x')
        })

        for (const part of ['?', '?a', 'eyJ-', 'eyJ-.', 'a.eyJ', 'eyJ', '://', '://a:', 'Bearer ']) {
            it(`should not become slow with a long text of "${part}"`, () => {
                const startedAt = performance.now()
                maskText(part.repeat(64_000 / part.length))
                maskText('a.' + part.repeat(64_000 / part.length) + '..')
                expect(performance.now() - startedAt).to.be.lessThan(300)
            })
        }

        it('should mask text values and error messages', () => {
            expect(describeValue({ a: 'Bearer abc' })).to.deep.equal({ a: '[REDACTED]' })
            expect(describeValue(new Error('Bearer abc'))).to.deep.equal({ name: 'Error', message: '[REDACTED]' })
        })
    })

    describe('text limit', () => {
        const ofLength = (length: number) => ({ a: 'x'.repeat(length - '{"a":""}'.length) })

        it('should keep 300 characters of JSON and cut 301', () => {
            expect(describeValue(ofLength(300))).to.deep.equal(ofLength(300))
            const cut = describeValue(ofLength(301)) as string
            expect(cut).to.equal(JSON.stringify(ofLength(301)).slice(0, 300) + '...')
        })

        it('should cut a plain text', () => {
            expect(describeValue('x'.repeat(301))).to.equal('x'.repeat(300) + '...')
            expect(describeText('x'.repeat(300))).to.equal('x'.repeat(300))
        })

        it('should never cut with 0', () => {
            use({ maxLength: 0 })
            expect(describeValue(ofLength(5000))).to.deep.equal(ofLength(5000))
        })

        it('should give the start of the real JSON when a nested value is cut', () => {
            const value = { list: Array.from({ length: 200 }, (_, i) => ({ i, text: `"${i}"` })), last: 1 }
            expect(describeValue(value)).to.equal(JSON.stringify(value).slice(0, 300) + '...')
        })

        it('should leave no part of a token at the cut position', () => {
            for (const lead of [250, 290, 297, 299]) {
                const text = describeText('x'.repeat(lead) + ' ' + jwt)
                expect(text).to.not.contain('ey')
                expect(JSON.stringify(describeValue({ a: 'x'.repeat(lead) + ' ' + jwt }))).to.not.contain('ey')
            }
        })

        it('should read only the beginning of a huge array', () => {
            let calls = 0
            const item = { toJSON: () => { calls++; return { a: 1 } } }
            describeValue(Array.from({ length: 100_000 }, () => item))
            expect(calls).to.be.within(1, 1000)
        })
    })

    describe('summaries', () => {
        it('should shorten objects of the browser', () => {
            expect(describeValue(document.createElement('input'))).to.equal('[Element input]')
            expect(describeValue(new Event('click'))).to.equal('[Event click]')
            expect(describeValue(new File(['abc'], 'secret-name.txt'))).to.equal('[File 3 bytes]')
            expect(describeValue(new FormData())).to.equal('[FormData]')
            expect(describeValue(window)).to.equal('[Element]')
            expect(describeValue(new Uint8Array(3))).to.equal('[Buffer 3 bytes]')
            expect(describeValue({ subscribe: () => { } })).to.equal('[Observable]')
            expect(describeValue(function save() { })).to.equal('[Function save]')
        })

        it('should write only the length of texts that are being typed', () => {
            expect(describeValue(['abc', { a: 'de', n: 12, ok: true }], { hideText: true }))
                .to.deep.equal(['[Text 3 characters]', { a: '[Text 2 characters]', n: '[Number]', ok: true }])
        })

        it('should describe anything that is thrown', () => {
            expect(describeError(new TypeError('Bearer abc')))
                .to.deep.equal({ name: 'TypeError', message: '[REDACTED]' })
            expect(describeError('no')).to.deep.equal({ name: 'Error', message: 'no' })
            expect(describeError(undefined)).to.deep.equal({ name: 'Error', message: 'undefined' })
            expect(describeError({ get message() { throw new Error('x') } }).name).to.equal('Error')
        })

        it('should never call then', () => {
            let calls = 0
            expect(describeValue({ then: () => { calls++ } })).to.equal('[Thenable]')
            expect(describeValue(Promise.resolve(1))).to.equal('[Promise]')
            expect(calls).to.equal(0)
        })
    })

    describe('unusual values', () => {
        it('should make values fit for JSON', () => {
            expect(describeValue(new TypeError('no'))).to.deep.equal({ name: 'TypeError', message: 'no' })
            expect(describeValue(new Date(0))).to.equal('1970-01-01T00:00:00.000Z')
            expect(describeValue(new Date(NaN))).to.equal('Invalid Date')
            expect(describeValue(new Map([['a', 1]]))).to.deep.equal([['a', 1]])
            expect(describeValue(new Set([1, 2]))).to.deep.equal([1, 2])
            expect(describeValue(12n)).to.equal('12')
            expect(describeValue(undefined)).to.equal(undefined)
            expect(describeValue(null)).to.equal(null)
            expect(describeValue(false)).to.equal(false)
        })

        it('should mask by key in a map with text keys', () => {
            expect(describeValue(new Map([['password', 'x']]))).to.deep.equal([['password', '[REDACTED]']])
        })

        it('should mark circular references but write shared objects twice', () => {
            const circular: any = { a: 1 }
            circular.self = circular
            expect(describeValue(circular)).to.deep.equal({ a: 1, self: '[Circular]' })
            const shared = { b: 2 }
            expect(describeValue([shared, shared])).to.deep.equal([{ b: 2 }, { b: 2 }])
        })

        it('should mark only the key whose getter throws', () => {
            const value = { a: 1, get b() { throw new Error('no') } }
            expect(describeValue(value)).to.deep.equal({ a: 1, b: '[Unreadable]' })
        })
    })

    it('should give text for log messages', () => {
        expect(describeText({ a: 1 })).to.equal('{"a":1}')
        expect(describeText('a')).to.equal('a')
        expect(describeText(undefined)).to.equal('undefined')
        expect(describeText(5)).to.equal('5')
    })
})
