# Finding the flows of an application

For whoever adds `@flowstory/angular`: usually an AI, with a developer who decides. A flow is one use case: something a user comes
to do, from the beginning until it is done or given up.

## 1. Read

- The routes: each page is a candidate.
- Forms and dialogs: what is sent, and by which method.
- Services with `post`, `put`, `patch` and `delete`: every change of data belongs to some use case.

## 2. Propose a list, and change no code yet

| Flow | Component | Ends |
|---|---|---|
| place an order | `OrderForm` | `send()` succeeds, or the form closes |
| browse orders | `OrderList` | the list closes |

- Name it after what the user wants, with a verb: "place an order", not "OrderForm".
- One flow for one goal. Opening, filling in, a failed try and the retry are the same flow.
- Mark the component that is there for the whole use case, usually the page or the form, not a button inside it.
- `endsFlow` is needed only when the component stays open after the work is done, such as a comment field that empties itself.
- Shared parts (header, menu, date picker, confirm dialog) are not flows. They join the flow around them.
- A flow inside another one is right only when the user could do it alone, such as logging in.

**Show the list to the developer and wait for the answer.**

## 3. Add the decorators

1. `@flow('...', { name: '...' })` on the components of the list.
2. `endsFlow: true` where the list says so. The method must **fail when the work failed**: if it catches the error itself, the
   flow ends although nothing was saved. Then put `endsFlow` on the method that runs only after success.
3. `@loggedMethod('...')` on handlers of buttons and forms, on methods of services that call the API, and on steps that decide
   something. Not on getters, formatting, or anything that runs for every row or in a template.
4. `@loggedClass({ name: '...' })` on the classes that got a `@loggedMethod` and have no `@flow`.
5. Fields with private data: add their keys to `maskKeys`, or set `signals: false`.

The description says why, in a few words: "sends the order", not "calls the send method".

## 4. Check

Record every flow once and read it: `await flowstory.getFlowEntries((await flowstory.listFlows())[0].flowId)`.

- `assumed: true` shows where a decorator is missing between the cause and the call.
- Each use case is one flow, with the right end.
- No password, token or private text is in it.
