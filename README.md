# @flowstory/angular

Records what happens in an Angular application as **flows**: one use case, such as "place an order", from the first click to the
database. The API requests of a flow have the same IDs in the log of a backend that uses `@flowstory/node`, so both sides fit
together in one diagram.

For Angular 21. Works without zone.js.

## Installation

```
npm install https://github.com/csabbal/flowstory-angular/releases/download/v0.3.1/flowstory-angular-0.3.1.tgz
```

## New version

Raise the version in `package.json` and in the address above, commit and push, then

```bash
npm run package
gh release create v<version> flowstory-angular-<version>.tgz
```

Never replace the file of a release: the lock files of the applications contain its checksum.

## Setup

```ts
// app.config.ts
import { flowStoryInterceptor, provideFlowStory } from '@flowstory/angular'

export const appConfig: ApplicationConfig = {
    providers: [
        provideFlowStory({ app: 'shop-web', backends: ['https://localhost:8600'] }),
        provideHttpClient(withInterceptors([authInterceptor, flowStoryInterceptor])), // the last one
    ],
}
```

> **CORS first.** The interceptor sends the headers `FlowStory-Request-Id` and `FlowStory-Caller-Id` to the addresses in
> `backends` and `privateBackends`. A backend on another address must allow both, otherwise the browser blocks **every request** of the application to
> it. The `cors` package of Express allows them by default; if you set `allowedHeaders`, add them there.

This alone records clicks, changed fields, `resource()` and `httpResource()` loads, and API requests. The page is the flow then.

## Decorators

```ts
@Component({ selector: 'app-order-form', ... })
@flow('place an order', { name: 'OrderForm' })
export class OrderForm {
    private readonly orders = inject(OrderService)

    @loggedMethod('sends the order', { endsFlow: true })
    async send() {
        await this.orders.create(this.form.getRawValue())
    }
}

@Injectable({ providedIn: 'root' })
@loggedClass({ name: 'OrderService' })
export class OrderService {
    @loggedMethod('saves a new order')
    create(order: Order) { ... }
}
```

| | Use |
|---|---|
| `@flow(name, options?)` | the component where a use case starts |
| `@loggedClass(options?)` | any other class that needs a name, or whose signals are recorded |
| `@loggedMethod(description?, { endsFlow }?)` | a method: input, output, error, duration |
| `traced('prices.calculate', fn)` | a plain function |
| `injectLogger(this).info(message, data?)` | a note |

Options of both class decorators: `name`, `description`, `capability`, `layer`, `signals: false` (do not record its signals),
`labels: false` (do not record the texts of its buttons). **Give a `name`:** production builds shorten the names of classes.

### When a flow starts and ends

- It starts when the component opens and ends when it closes. Components inside it, and dialogs that it opens, belong to it.
- **A flow inside another one**, such as a comment field on the page of a post, starts only when the user does something in it.
  Until then, and after it has ended, everything belongs to the flow around it.
- `endsFlow: true` also ends it when the method succeeds. What the user does next on the same page is a **new flow** with the same
  name. After an error the flow goes on, so the failed try and the retry are together.
- An answer that comes after the end still belongs to its old flow.
- Without a marked component, the page is the flow: `page /orders`.

`assumed: true` on an entry means that its cause is not certain, so the flow is only likely.

A click on a link is the cause of the page that opens, until that page has loaded. The page has a flow of its own, so the
`callerId` of its first entries can be in the flow before. All flows of one visit have the same `visitId`: everything in a tab
without a pause of 30 minutes, also across a reload or a login on another page.

### Which component a click belongs to

No decorator is needed for that in development builds: Angular knows in which template an element is. `component` is the closest
component with a decorator, and `part` the one inside it in which the user clicked, for example `Select` in `OrderForm`. Without
any decorator around it, `component` is that component itself, such as `Header`. Production builds of Angular do not have this
information, so there only components with a decorator are known.

## Sending a flow

The button in the corner sends the last flow. The first time it asks for the address of the collector, and the browser remembers
it; the application never contains it. "Send everything automatically" sends every flow by itself, also while it is still open.
When the collector is not running, the flows wait for it.

The same from code, or from the console through `window.flowstory`:

```ts
const [latest] = await listFlows()
await sendLogs('http://localhost:4000', latest.flowId)
```

It is a `POST` to `/api/flows` with `{ v, app, flow, entries }`. Sending a flow again has the same `flowId`, so the collector
replaces it. The collector must allow the address of the application in its CORS settings.

## Options

| Option | Default |
|---|---|
| `app` | required |
| `enabled` | on in development builds, off in production |
| `backends` | only the address of the application itself |
| `privateBackends` | `[]`, servers that get the IDs too, but whose query, body and answer are never recorded, such as a login server |
| `maxLength` of each input and output | `300`, `0` for no limit |
| `maskKeys` | `[]`, more words that make a key sensitive |
| `console` | `false`, `true` also writes readable lines, with input and output |
| `keepHours` | `24` |
| `panel`, the button in the corner | `true` |
| `description`, `version`, `capabilities` | none; the same as in `@flowstory/node` |

If the database of the browser does not answer within 3 seconds, for example because another tab keeps it locked, there is a
warning, and what happened since the page was loaded can still be sent.

Switched off, nothing is stored, sent or shown, and methods are called directly.

## Privacy

- What is typed is not in the events: they say "Title changed", and methods called while typing get `[Text 5 characters]`.
- **Methods called by a button do record their input**, so `send({ text })` contains the text. Values under keys like `password`,
  `token`, `secret`, `authorization` and `cookie` are masked everywhere; add your own with `maskKeys`.
- Signals can hold what was typed. Use `signals: false` or `maskKeys` for them.
- Of requests to other servers, only method, path, status and duration are recorded, and they get no IDs.
- Everything stays in the browser (IndexedDB) until you send it.

## Limits

- Parts of Angular that are not public are used in one file, `internals.ts`. Each new Angular version has to be tested. If the
  part for resources is missing, there is a warning, and their loads are not recorded.
- Methods written as fields (`save = () => {}`) can not be decorated; use a method or `traced`.
- After an `await` in a class **without** decorators, or with `#private` fields, the cause is lost. The entry is `assumed`, or
  belongs to the component.
- The same happens in an `effect()` that starts something inside `untracked()`.
- Only events with a handler in a template are seen, not `fromEvent()` or `addEventListener()`.
- Unit tests of an application that Angular compiles in the browser way (JIT) run, but record nothing about components.

## Finding the flows of an application

[docs/finding-flows.md](docs/finding-flows.md) is written for an AI or a developer who adds the package.

## Development

```
npm test                 # unit tests
npm run test:browser     # packs the package, installs it in test-app, and uses that in Chromium
npm run test:browser -- --only "two comments" --print
```

`CHROMIUM=/path/to/chrome` sets another browser.
