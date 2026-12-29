// The page, a backend with the real @flowstory/node, a foreign server and a collector, each on a free port
import { createRequire } from 'node:module'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const require = createRequire(import.meta.url)
const express = require('../../../node_modules/express')
const node = require('../../node')
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const listen = app => new Promise(resolve => {
    const server = app.listen(0, '127.0.0.1', () => resolve({ server, url: `http://localhost:${server.address().port}` }))
})
const allow = headers => (req, res, next) => {
    res.set({ 'access-control-allow-origin': '*', 'access-control-allow-headers': headers })
    if (req.method === 'OPTIONS') res.sendStatus(204)
    else next()
}

export async function startServers(dists, logDir) {
    node.initFlowStory({ app: 'test-api', logDir, flow: true, console: false })
    const received = dists.map(() => ({ foreign: [], flows: [], api: [], failNextSave: false }))
    // the origin tells which build a request comes from
    const origins = []
    const from = req => received[origins.indexOf(req.headers.origin)]

    const api = express()
    api.use(allow('authorization, content-type, flowstory-request-id, flowstory-caller-id'), express.json())
    api.use((req, res, next) => { from(req)?.api.push(req.headers); next() })
    api.use(node.flowStoryMiddleware)
    api.get('/api/list/:name', async (req, res) => { await wait(5 + Math.random() * 20); res.json(['x', 'y']) })
    api.post('/api/image/:name', async (req, res) => { await wait(Number(req.query.ms)); res.json({ id: req.params.name }) })
    api.post('/api/post', (req, res) => {
        const { failNextSave } = from(req)
        from(req).failNextSave = false
        if (failNextSave) res.status(409).json({})
        else res.json({ id: 'p1' })
    })
    api.post('/api/post/:id/comment', async (req, res) => { await wait(5); res.status(201).json(req.body) })

    // does not allow the headers of FlowStory, as a stranger would not
    const foreign = express()
    foreign.use(allow('content-type'), express.json())
    foreign.post('/other', (req, res) => { from(req).foreign.push(req.headers); res.json({ token: 'secret-answer' }) })

    const collector = express()
    collector.use(allow('content-type'), express.json({ limit: '5mb' }))
    collector.post('/api/flows', (req, res) => { from(req).flows.push(req.body); res.json({}) })

    const [apiServer, foreignServer, collectorServer] = await Promise.all([api, foreign, collector].map(listen))
    const pages = await Promise.all(dists.map(dist => {
        const page = express()
        const index = readFileSync(join(dist, 'index.html'), 'utf8').replace('<base',
            `<script>window.API='${apiServer.url}';window.FOREIGN='${foreignServer.url}'</script><base`)
        page.use((req, res) => {
            const file = join(dist, req.path)
            if (req.path !== '/' && existsSync(file) && statSync(file).isFile()) res.sendFile(file)
            else res.type('html').send(index)
        })
        return listen(page)
    }))
    origins.push(...pages.map(({ url }) => url))
    const servers = [apiServer, foreignServer, collectorServer, ...pages]
    return {
        pages: pages.map(({ url }) => url), collector: collectorServer.url, received,
        getRequestLog: id => node.getRequestLog(id, { logDir }),
        close: async () => {
            servers.forEach(({ server }) => { server.closeAllConnections(); server.close() })
            await node.closeFlowStory()
        }
    }
}
