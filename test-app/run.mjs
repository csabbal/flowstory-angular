// Packs the package, installs it in the test app, and uses the app in a real browser.
// node test-app/run.mjs [--only <part of a test name>] [--print]
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { chromium } from 'playwright-core'
import { startServers } from './server.mjs'
import { scenarios } from './scenarios.mjs'
import { flowsOf, print } from './read.mjs'

const run = promisify(execFile)
const here = dirname(fileURLToPath(import.meta.url))
const packageDir = join(here, '..')
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : ''
const bin = name => [join(packageDir, 'node_modules/.bin', name), join(packageDir, '../../node_modules/.bin', name)]
    .find(existsSync)
const call = (file, args, cwd) => run(file, args, { cwd, env: { ...process.env, NG_CLI_ANALYTICS: 'false' } })
    .catch(error => { throw new Error(`${args.join(' ')}\n${error.stdout}\n${error.stderr}`) })

const work = await mkdtemp(join(tmpdir(), 'flowstory-angular-'))
// Chromium from snap may only use its own folder
const profile = join(homedir(), 'snap/chromium/common', `flowstory-test-${process.pid}`)
const builds = ['development', 'production']
let failed = 0, servers

async function runAll(build, index, selected) {
    const executablePath = process.env.CHROMIUM ?? '/snap/bin/chromium'
    const context = await chromium.launchPersistentContext(`${profile}-${build}`, { executablePath, headless: true })
    try {
        for (const scenario of selected) await runOne(context, build, index, scenario)
    } finally {
        await context.close()
    }
}

async function runOne(context, build, index, { name, path, test }) {
    const page = await context.newPage()
    page.setDefaultTimeout(5000)
    const problems = [], warnings = []
    page.on('pageerror', error => problems.push(error.message))
    page.on('console', message => {
        if (message.type() === 'error') problems.push(message.text())
        if (message.type() === 'warning') warnings.push(message.text())
    })
    const click = text => page.getByRole('button', { name: text, exact: true }).click()
    try {
        await page.goto(servers.pages[index] + path)
        await test({ page, servers: { ...servers, received: servers.received[index] }, index, problems, warnings, click })
        console.log(`ok   ${build}: ${name}`)
    } catch (error) {
        failed++
        console.log(`FAIL ${build}: ${name}\n${error.message}`)
    }
    if (process.argv.includes('--print')) print(await flowsOf(page).catch(() => []))
    await page.evaluate(() => localStorage.clear()).catch(() => { })
    await page.close()
}

async function install() {
    await call('npm', ['run', 'build'], packageDir)
    await call('npm', ['pack', '--pack-destination', work], join(packageDir, 'dist'))
    const installed = join(here, 'node_modules/@flowstory/angular')
    await rm(installed, { recursive: true, force: true })
    await mkdir(installed, { recursive: true })
    await call('sh', ['-c', `tar xzf ${work}/*.tgz -C ${installed} --strip-components=1`])
    await Promise.all(builds.map(configuration => call(bin('ng'), ['build', '--configuration', configuration], here)))
}

try {
    if (!process.argv.includes('--reuse')) await install()

    servers = await startServers(['dist', 'dist-prod'].map(name => join(here, name, 'browser')), join(work, 'logs'))
    const selected = scenarios.filter(({ name }) => name.includes(only))
    // each build has its own browser profile and origin, so they can run at the same time
    await Promise.all(builds.map((build, index) => runAll(build, index, selected)))
    console.log(failed ? `${failed} failed` : `all ${selected.length * 2} passed`)
} catch (error) {
    failed++
    console.error(error.message)
} finally {
    await servers?.close()
    await Promise.all(builds.map(build => rm(`${profile}-${build}`, { recursive: true, force: true })))
    await rm(work, { recursive: true, force: true })
}
process.exit(failed ? 1 : 0)
