import assert from 'node:assert/strict'
import { flowsOf, pathsOf, visitPathsOf } from './read.mjs'

const settle = page => page.waitForTimeout(250)
const named = (flows, name) => flows.filter(flow => flow.name === name)
const has = (flow, ...paths) => {
    const found = pathsOf(flow)
    paths.forEach(path => assert.ok(found.includes(path), `missing: ${path}\nfound:\n  ${found.join('\n  ')}`))
}
const lacks = (flow, ...paths) => paths.forEach(path => assert.ok(!pathsOf(flow).some(found => found.includes(path)), path))
const upload = (button, name) =>
    `user:PostForm.click > PostForm.addImage > ImageService.upload > HttpClient.POST /api/image/${name}`

async function allRequestsAreInTheBackendLog(flows, servers) {
    const requests = flows.flatMap(({ entries }) => entries)
        .filter(({ event, requestId, target }) => event === 'starts' && requestId && servers.api !== target)
    assert.ok(requests.length > 0)
    await new Promise(resolve => setTimeout(resolve, 100))
    for (const { requestId, callId, method } of requests) {
        const log = await servers.getRequestLog(requestId)
        assert.ok(log.some(({ data }) => data?.callerId === callId), `${method} is not in the backend log`)
    }
}

export const scenarios = [
    {
        name: 'a click on a link is the cause of the page that opens', path: '/plain',
        async test({ page, index, servers }) {
            await page.getByRole('link', { name: 'Article' }).click()
            await settle(page)
            const flows = await flowsOf(page)
            assert.deepEqual(flows.map(({ name }) => name), ['page /plain', 'read an article'], 'no empty flows')
            const click = index === 0 ? 'user:App.click' : 'user:undefined.click'
            const found = visitPathsOf(flows).map(path => path.replace(' ?', ''))
            const load = 'HttpClient.GET /api/list'
            const image = flows[1].entries.find(({ method }) => method === 'picture')?.component
            for (const path of [`${click} > ArticlePage opened`, `${click} > ListsService.load > ${load}/resolved`,
                // production builds shorten the name of the class
                `${click} > ${index === 0 ? 'PlainImage' : image}.picture > ${load}/picture`]) {
                assert.ok(found.includes(path), `missing: ${path}\nfound:\n  ${found.join('\n  ')}`)
            }
            const [plain, article] = flows
            assert.equal(article.entries[0].openedBy, plain.flowId)
            assert.ok(image, 'the image is in the new flow')
            assert.match(article.visitId, /^[0-9a-f]{12}$/)
            assert.equal(article.visitId, plain.visitId)
            await allRequestsAreInTheBackendLog(flows, servers)
        }
    },
    {
        name: 'after the page has loaded, the click on the link is no cause any more', path: '/plain',
        async test({ page, click }) {
            await page.getByRole('link', { name: 'Article' }).click()
            await settle(page)
            await click('Like')
            await page.evaluate(() => history.back())
            await settle(page)
            const paths = visitPathsOf(await flowsOf(page))
            assert.ok(paths.includes('user:ArticlePage.click > ArticlePage.like'), paths.join('\n'))
            assert.equal(paths.filter(path => path.includes('ArticlePage opened')).length, 1)
        }
    },
    {
        name: 'a flow inside another one starts when the user does something in it', path: '/article',
        async test({ page, click, index }) {
            await settle(page)
            assert.deepEqual((await flowsOf(page)).map(({ name }) => name).filter(name => name.startsWith('write')), [])
            await page.getByText('Your turn').click()
            await page.getByLabel('Reply', { exact: true }).click()
            for (const text of ['first', 'second']) {
                await page.getByLabel('Reply', { exact: true }).fill(text)
                await click('Reply now')
                await settle(page)
            }
            await click('Like')
            const flows = await flowsOf(page)
            const [article] = named(flows, 'read an article'), replies = named(flows, 'write a reply')
            assert.equal(replies.length, 2)
            has(article, 'ReplyForm opened', 'ReplyForm.ngOnInit', 'user:ArticlePage.click > ArticlePage.like')
            for (const reply of replies) {
                assert.equal(reply.entries[0].openedBy, article.flowId)
                has(reply, 'user:ReplyForm.click > ReplyForm.send > HttpClient.POST /api/post/1/comment')
                // no "click form", no click only to put the cursor into a field, no second entry for the submit
                assert.deepEqual(reply.entries.filter(({ event }) => event === 'user').map(({ message }) => message),
                    ['field "Reply" changed', 'button "Reply now"'])
            }
            lacks(article, 'user:ReplyForm')
            const button = replies[0].entries.find(({ message }) => message === 'button "Reply now"')
            assert.equal(button.part, index === 0 ? 'WrappedButton' : undefined)
        }
    },
    {
        name: 'a form is one flow, from opening to the successful save', path: '/post',
        async test({ page, click, servers, problems }) {
            await page.waitForTimeout(200)
            await page.getByLabel('Title').pressSequentially('typed-secret')
            await page.getByLabel('Title').press('Enter')
            await click('Pick tag')
            await page.evaluate(() => document.querySelectorAll('post-form > button')
                .forEach(button => button.textContent.includes('Image') && button.click()))
            await click('Check')
            await settle(page)
            servers.received.failNextSave = true
            await click('Save')
            await settle(page)
            await click('Save')
            await settle(page)
            const flows = await flowsOf(page)
            const [flow, ...others] = named(flows, 'write a post')
            const saves = flow.entries.filter(({ method, event }) => method === 'save' && event !== 'starts')
            assert.deepEqual(saves.map(({ event }) => event), ['failed', 'failed', 'finished', 'finished'])
            assert.ok(flow.endedAt && flow.failed)
            has(flow, 'PostForm opened', 'TagPicker opened', 'PostForm.ngOnInit > ListsService.load > HttpClient.GET /api/list/categories',
                'PostForm.ngOnInit > ListsService.load > HttpClient.GET /api/list/series', 'PostForm.ngOnInit > PostForm.ready',
                'TagPicker.tags > ListsService.load > HttpClient.GET /api/list/tags',
                'user:PostForm.keydown Enter > PostForm.enter', 'user:TagPicker.click > TagPicker.pick > PostForm.addTag',
                upload('Image A', 'A'), upload('Image B', 'B'),
                'user:PostForm.click > PostForm.addImage > PostForm.imageAdded',
                'user:PostForm.click > PostForm.addImage > changed:PostForm.images',
                'user:PostForm.click > PostForm.check > ListsService.load > HttpClient.GET /api/list/checked',
                'user:PostForm.click > PostForm.check > ListsService.load > HttpClient.GET /api/list/cold',
                'user:PostForm.click > PostForm.check > PostForm.timer',
                'user:PostForm.click > PostForm.save > PostsApi.save > HttpClient.POST /api/post')
            assert.equal(flow.entries.filter(entry => entry.assumed).length, 0)
            assert.equal(others.length, 0)
            const typed = flow.entries.filter(entry => entry.event === 'user' && entry.message.startsWith('field'))
            assert.deepEqual(typed.map(({ message }) => message), ['field "Title" changed', 'field "Title"'])
            assert.ok(flow.entries.some(({ message }) => message === 'button "Image B"'))
            const note = flow.entries.find(entry => entry.event === 'note')
            assert.deepEqual([note.message, note.input, note.method], ['half way', { password: '[REDACTED]' }, 'check'])
            assert.equal(await page.textContent('#images'), '2 kept')
            assert.doesNotMatch(JSON.stringify(flows), /typed-secret|secret-body|secret-note/)
            assert.doesNotMatch(JSON.stringify(flows), /typed/)
            await allRequestsAreInTheBackendLog(flows, servers)
            assert.ok(problems.length <= 2, `only the failed save is reported: ${problems.join(' | ')}`)
        }
    },
    {
        name: 'a late answer stays in the flow that the closed form had', path: '/post',
        async test({ page, click }) {
            await page.waitForTimeout(200)
            await click('Late')
            await click('Close')
            await page.waitForURL('**/comments')
            await page.waitForTimeout(300)
            const flows = await flowsOf(page)
            const [flow, ...others] = named(flows, 'write a post')
            assert.equal(others.length, 0)
            assert.ok(flow.endedAt)
            const path = 'user:PostForm.click > PostForm.late > '
            has(flow, 'PostForm closed', `${path}ImageService.upload > HttpClient.POST /api/image/late`, `${path}PostForm.imageAdded`)
            const events = flow.entries.map(({ event, method }) => `${event} ${method ?? ''}`)
            assert.ok(events.indexOf('starts imageAdded') > events.indexOf('flow-ends '), 'the answer came after the end')
            assert.equal(named(flows, 'write a comment').length, 1)
            lacks(named(flows, 'write a comment')[0], 'PostForm')
        }
    },
    {
        name: 'two comments on the same page are two flows', path: '/comments',
        async test({ page, click, servers }) {
            for (const text of ['first', 'second']) {
                await page.getByLabel('Your comment').fill(`${text}-comment`)
                await click('Send')
                await settle(page)
            }
            let flows = named(await flowsOf(page), 'write a comment')
            assert.equal(flows.length, 2, 'no flow is created when nothing more happens')
            for (const flow of flows) {
                assert.ok(flow.endedAt)
                has(flow, 'user:CommentsPage.input > CommentsPage.typed',
                    'user:CommentsPage.click > CommentsPage.send > HttpClient.POST /api/post/65f1/comment')
                assert.doesNotMatch(JSON.stringify(flow.entries.filter(({ event }) => event === 'user')), /-comment/)
                const typed = flow.entries.find(({ event, method }) => event === 'starts' && method === 'typed')
                assert.match(String(typed.input), /Text \d+ characters/)
            }
            await page.getByRole('link', { name: 'Plain' }).click()
            await settle(page)
            flows = await flowsOf(page)
            const comments = named(flows, 'write a comment')
            assert.equal(comments.length, 2)
            lacks(comments[0], 'CommentsPage closed')
            has(comments[1], 'CommentsPage closed')
            await allRequestsAreInTheBackendLog(comments, servers)
        }
    },
    {
        name: 'signals and resources know the click that changed them', path: '/filter',
        async test({ page, click, servers }) {
            await settle(page)
            for (const button of ['Oldest first', 'Next page', 'Reload', 'Size']) {
                await click(button)
                await page.waitForTimeout(120)
            }
            const [flow, ...others] = named(await flowsOf(page), 'browse posts')
            assert.equal(others.length, 0)
            const click1 = 'user:PostFilter.click > '
            has(flow, `${click1}changed:PostFilter.sort`, `${click1}PostFilter.posts > HttpClient.GET /api/list/oldest`,
                `${click1}changed:PagedService.offset`, `${click1}PagedService.list > HttpClient.GET /api/list/page1`,
                `${click1}PagedService.size > HttpClient.GET /api/list/size10`, `${click1}changed:PostFilter.size`,
                `${click1}ListsService.load > HttpClient.GET /api/list/from-effect`,
                'PostFilter.posts > HttpClient.GET /api/list/newest')
            const reloads = flow.entries.filter(({ event, method }) => event === 'starts' && method === 'posts')
            assert.equal(reloads.length, 3)
            const clicks = flow.entries.filter(({ event }) => event === 'user')
            assert.equal(reloads[2].callerId, clicks[2].callId, 'the reload belongs to its own click')
            const change = flow.entries.find(({ event, method }) => event === 'changed' && method === 'sort')
            assert.deepEqual([change.input, change.output], ['newest', 'oldest'])
            const load = flow.entries.find(({ event, method }) => event === 'finished' && method === 'posts')
            assert.deepEqual(load.output, ['x', 'y'])
            await allRequestsAreInTheBackendLog([flow], servers)
        }
    },
    {
        name: 'dialogs belong to the flow that opened them', path: '/orders',
        async test({ page, click }) {
            await click('Ask')
            await click('Confirm')
            await click('Undecorated')
            await click('Price')
            await click('Needs login')
            await click('Log in')
            const flows = await flowsOf(page)
            const [orders] = named(flows, 'manage orders'), [login] = named(flows, 'log in')
            has(orders, 'user:OrdersPage.click > OrdersPage.ask > ConfirmDialog opened',
                'user:ConfirmDialog.click > ConfirmDialog.confirm', 'user:OrdersPage.click > OrdersPage.price > prices.calculate')
            assert.ok(orders.entries.some(({ message }) => message === 'button "Undecorated"'))
            has(orders, 'user:OrdersPage.click > OrdersPage.login > LoginDialog opened')
            has(login, 'user:LoginDialog.click > LoginDialog.login')
            assert.equal(login.entries[0].openedBy, orders.flowId)
        }
    },
    {
        name: 'a foreign server gets no IDs, and nothing of its request is recorded', path: '/orders',
        async test({ page, click, servers }) {
            await click('Foreign')
            await settle(page)
            const flows = await flowsOf(page)
            has(named(flows, 'manage orders')[0], 'user:OrdersPage.click > OrdersPage.foreign > HttpClient.POST /other')
            const headers = servers.received.foreign.at(-1)
            assert.ok(headers)
            assert.equal(Object.keys(headers).filter(name => name.startsWith('flowstory')).length, 0)
            assert.doesNotMatch(JSON.stringify(flows), /secret-code|secret-answer/)
        }
    },
    {
        name: 'a private backend gets the IDs, but nothing of its request is recorded', path: '/orders?private',
        async test({ page, click, servers }) {
            await click('Foreign')
            await settle(page)
            const flows = await flowsOf(page)
            const request = named(flows, 'manage orders')[0].entries
                .find(({ method, event }) => method === 'POST /other' && event === 'starts')
            const headers = servers.received.foreign.at(-1)
            assert.equal(headers['flowstory-request-id'], request.requestId)
            assert.equal(headers['flowstory-caller-id'], request.callId)
            assert.doesNotMatch(JSON.stringify(flows), /secret-code|secret-answer/)
        }
    },
    {
        name: 'without a marked component the page is the flow', path: '/plain?search=typed',
        async test({ page, click, index }) {
            await click('Hello')
            await page.getByRole('link', { name: 'Filter' }).click()
            await settle(page)
            const flows = await flowsOf(page)
            const [flow] = named(flows, 'page /plain')
            assert.ok(flow, flows.map(({ name }) => name).join())
            const hello = flow.entries.find(({ message }) => message === 'button "Hello"')
            assert.equal(hello.component, index === 0 ? 'PlainPage' : undefined)
            assert.equal(named(flows, 'browse posts').length, 1)
            assert.doesNotMatch(JSON.stringify(flows), /search=/)
        }
    },
    {
        name: 'an error that nobody catches is still reported', path: '/post',
        async test({ page, click, problems }) {
            await click('Unhandled')
            await settle(page)
            assert.equal(problems.filter(text => text.includes('nobody catches this')).length, 1, problems.join('\n'))
        }
    },
    {
        name: 'the button in the corner asks for the address once and sends the last flow', path: '/comments',
        async test({ page, click, servers }) {
            await page.getByLabel('Your comment').fill('for the panel')
            await click('Send: write a comment')
            await page.getByLabel('Address of the FlowStory collector').fill('nonsense')
            await click('Save and send')
            assert.equal(await page.getByLabel('Address of the FlowStory collector').isVisible(), true)
            await page.getByLabel('Address of the FlowStory collector').fill('http://localhost:1')
            await click('Save and send')
            await page.getByText('Not sent to http://localhost:1').waitFor()
            await page.getByLabel('Address of the FlowStory collector').fill(servers.collector)
            await click('Save and send')
            await page.getByText('Sent: write a comment').waitFor()
            const first = servers.received.flows.at(-1)
            await click('Send: write a comment')
            await page.waitForTimeout(200)
            const second = servers.received.flows.at(-1)
            assert.notEqual(first, second)
            assert.deepEqual(first, second, 'sending twice gives the same')
            assert.equal(first.app.app, 'test-web')
            assert.equal(first.flow.name, 'write a comment')
            assert.deepEqual(first.entries.filter(({ event }) => event === 'user').map(({ message }) => message),
                ['field "Your comment" changed'], 'the button records nothing about itself')
        }
    },
    {
        name: 'everything can be sent automatically, also while a flow is open and after a reload', path: '/comments',
        async test({ page, click, servers }) {
            await page.getByLabel('Address of the collector').click()
            await page.getByLabel('Address of the FlowStory collector').fill(servers.collector)
            await page.getByLabel('Send everything automatically').check()
            await click('Save and send')
            const before = servers.received.flows.length
            await page.getByLabel('Your comment').fill('automatic')
            await page.waitForTimeout(2000)
            const sent = () => servers.received.flows.slice(before)
            const typed = ({ entries }) => entries.some(({ message }) => message === 'field "Your comment" changed')
            assert.ok(sent().some(log => typed(log) && !log.flow.endedAt), 'the open flow was sent')
            await click('Send')
            // too early for the timer, so the next page load has to send it
            await page.waitForTimeout(300)
            await page.reload()
            await page.waitForTimeout(2500)
            assert.ok(sent().some(log => typed(log) && log.flow.endedAt), 'the ended flow was sent')
        }
    },
    {
        name: 'nothing is lost when the page is reloaded', path: '/comments',
        async test({ page }) {
            await page.getByLabel('Your comment').fill('before the reload')
            await page.reload()
            const flows = await page.evaluate(() => window.flowstory.listFlows())
            const entries = await page.evaluate(async id => window.flowstory.getFlowEntries(id),
                flows.filter(({ name, lastUserAt }) => name === 'write a comment' && lastUserAt)[0].flowId)
            assert.ok(entries.some(({ event, message }) => event === 'user' && message.includes('Your comment')))
        }
    },
    {
        name: 'switched off, the app works as without the package', path: '/post?off',
        async test({ page, click, servers, problems }) {
            await click('Image A')
            await settle(page)
            assert.equal(await page.textContent('#images'), '1 kept')
            assert.equal(await page.evaluate(() => 'flowstory' in window), false)
            assert.equal(await page.locator('flowstory-panel').count(), 0)
            const headers = servers.received.api.at(-1)
            assert.equal(headers.authorization, 'Bearer abc')
            assert.equal(headers['flowstory-request-id'], undefined)
            assert.deepEqual(problems, [])
        }
    },
    {
        name: 'a flow can be sent although another tab keeps the database locked', path: '/comments',
        async test({ page, click, servers, warnings, problems }) {
            await page.getByLabel('Your comment').fill('before the lock')
            await settle(page)
            const other = await page.context().newPage()
            await other.goto(`${new URL(page.url()).origin}/plain?off`)
            await other.evaluate(() => new Promise(resolve => {
                const request = indexedDB.open('flowstory')
                request.onsuccess = () => {
                    const store = request.result.transaction(['entries', 'flows'], 'readwrite').objectStore('flows')
                    // one request after the other keeps the transaction alive
                    const again = () => { store.count().onsuccess = again }
                    again()
                    resolve()
                }
            }))
            await page.bringToFront()
            await page.getByLabel('Address of the collector').click()
            await page.getByLabel('Address of the FlowStory collector').fill(servers.collector)
            await click('Save and send')
            await page.getByText('Sent: write a comment').waitFor({ timeout: 12_000 })
            await other.close()
            const { entries } = servers.received.flows.at(-1)
            assert.deepEqual(entries.filter(({ event }) => event === 'user').map(({ message }) => message),
                ['field "Your comment" changed'])
            assert.equal(warnings.filter(text => text.includes('does not answer')).length, 1)
            assert.deepEqual(problems, [])
        }
    },
    {
        name: 'without a database the app works, with one warning', path: '/post?noDatabase',
        async test({ page, click, warnings, problems }) {
            await click('Image A')
            await settle(page)
            assert.equal(await page.textContent('#images'), '1 kept')
            has(named(await flowsOf(page), 'write a post')[0], upload('Image A', 'A'))
            assert.equal(warnings.filter(text => text.includes('[flowstory]')).length, 1, warnings.join('\n'))
            assert.deepEqual(problems, [])
        }
    }
]
