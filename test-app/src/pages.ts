import { HttpClient } from '@angular/common/http'
import {
    ApplicationRef, ChangeDetectionStrategy, Component, EnvironmentInjector, Injectable, OnInit, createComponent,
    effect, inject, linkedSignal, model, output, resource, signal
} from '@angular/core'
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms'
import { Router, RouterLink, RouterOutlet } from '@angular/router'
import { flow, injectLogger, loggedClass, loggedMethod, traced } from '@flowstory/angular'
import { firstValueFrom } from 'rxjs'
import { API, FOREIGN, ImageService, ListsService, PagedService, PlainService, PostsApi } from './api'

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

@Component({
    selector: 'tag-picker',
    template: `<button (click)="pick('angular')">Pick tag</button>{{ tags.value()?.length }}`,
    changeDetection: ChangeDetectionStrategy.OnPush
})
@loggedClass({ name: 'TagPicker' })
export class TagPicker {
    private readonly lists = inject(ListsService)
    readonly picked = output<string>()
    readonly tags = resource({ loader: () => firstValueFrom(this.lists.load('tags')) })

    @loggedMethod('picks a tag')
    async pick(tag: string) {
        await Promise.resolve()
        this.picked.emit(tag)
    }
}

@Component({
    selector: 'post-form',
    imports: [ReactiveFormsModule, TagPicker],
    changeDetection: ChangeDetectionStrategy.OnPush,
    providers: [{ provide: 'own provider', useValue: 'kept' }],
    template: `
        <label>Title <input [formControl]="title" (keydown.enter)="enter()"></label>
        <tag-picker (picked)="addTag($event)" />
        <button (click)="addImage('A', 60)">Image A</button>
        <button (click)="addImage('B', 20)"><i aria-hidden="true">icon_name</i> Image B</button>
        <button (click)="check()">Check</button>
        <button (click)="save()">Save</button>
        <button (click)="late()">Late</button>
        <button (click)="close()">Close</button>
        <button (click)="unhandled()">Unhandled</button>
        <output id="images">{{ images() }} {{ own }}</output>`
})
@flow('write a post', { name: 'PostForm' })
export class PostForm implements OnInit {
    private readonly lists = inject(ListsService)
    private readonly imageService = inject(ImageService)
    private readonly api = inject(PostsApi)
    private readonly plain = inject(PlainService)
    private readonly router = inject(Router)
    private readonly logger = injectLogger(this)
    protected readonly own = inject<string>('own provider' as never)
    protected readonly title = new FormControl('', { nonNullable: true })
    protected readonly images = signal(0)

    @loggedMethod('opens the form')
    async ngOnInit() {
        this.title.valueChanges.subscribe(title => this.titleChanged(title))
        await firstValueFrom(this.lists.load('categories'))
        await Promise.all([firstValueFrom(this.lists.load('languages')), firstValueFrom(this.lists.load('series'))])
        this.ready()
    }

    @loggedMethod() ready() { }
    @loggedMethod() titleChanged(_title: string) { }
    @loggedMethod() enter() { }
    @loggedMethod() addTag(_tag: string) { }

    @loggedMethod('adds an image')
    async addImage(name: string, ms: number) {
        await this.imageService.upload(name, ms)
        this.images.update(count => count + 1)
        this.imageAdded(name)
    }

    @loggedMethod() imageAdded(_name: string) { }

    @loggedMethod('checks the post')
    async check() {
        await wait(5)
        this.logger.info('half way', { password: 'secret-note' })
        await this.plain.check('checked')
        await firstValueFrom(this.plain.cold('cold'))
        setTimeout(() => this.timer(), 5)
    }

    @loggedMethod() timer() { }

    @loggedMethod('sends the post', { endsFlow: true })
    async save() {
        await this.api.save({ title: 'x', password: 'secret-body' })
    }

    @loggedMethod()
    async late() {
        await this.imageService.upload('late', 150)
        this.imageAdded('late')
    }

    @loggedMethod()
    async unhandled() {
        throw new Error('nobody catches this')
    }

    @loggedMethod('leaves the form')
    close() {
        void this.router.navigateByUrl('/comments')
    }
}

/** The decorator stands above the one of Angular here */
@flow('write a comment', { name: 'CommentsPage' })
@Component({
    selector: 'comments-page',
    template: `
        <textarea #text aria-label="Your comment" (input)="typed(text.value)"></textarea>
        <button (click)="send(text.value)">Send</button>
        <output id="sent">{{ sent() }}</output>`
})
export class CommentsPage {
    private readonly http = inject(HttpClient)
    protected readonly sent = signal(0)

    @loggedMethod() typed(_text: string) { }

    @loggedMethod('sends the comment', { endsFlow: true })
    async send(text: string) {
        const comment = { text }
        await firstValueFrom(this.http.post(`${API}/api/post/65f1/comment`, comment))
        this.sent.update(count => count + 1)
    }
}

/** Only signals, no logged method */
@Component({
    selector: 'post-filter',
    template: `
        <button (click)="sort.set('oldest')">Oldest first</button>
        <button (click)="paged.next()">Next page</button>
        <button (click)="posts.reload()">Reload</button>
        <button (click)="size.set(20)">Size</button>
        <output>{{ posts.value()?.length }}{{ paged.list.value()?.length }}{{ paged.size.value()?.length }}
            {{ linked() }}{{ size() }}</output>`
})
@flow('browse posts', { name: 'PostFilter' })
export class PostFilter {
    private readonly http = inject(HttpClient)
    private readonly lists = inject(ListsService)
    protected readonly paged = inject(PagedService)
    protected readonly sort = signal('newest')
    readonly size = model(10)
    protected readonly linked = linkedSignal(() => `${this.sort()}!`)
    protected readonly posts = resource({
        params: () => this.sort(),
        loader: ({ params }) => firstValueFrom(this.http.get<string[]>(`${API}/api/list/${params}`))
    })

    constructor() {
        effect(() => {
            if (this.sort() !== 'newest') void firstValueFrom(this.lists.load('from-effect'))
        })
    }
}

@Component({ selector: 'confirm-dialog', template: `<button (click)="confirm()">Confirm</button>` })
@loggedClass({ name: 'ConfirmDialog' })
export class ConfirmDialog {
    @loggedMethod() confirm() { }
}

@Component({ selector: 'login-dialog', template: `<button (click)="login()">Log in</button>` })
@flow('log in', { name: 'LoginDialog' })
export class LoginDialog {
    @loggedMethod() login() { }
}

/** Opens components outside of its own, as dialog libraries do */
@Injectable({ providedIn: 'root' })
export class Dialogs {
    private readonly application = inject(ApplicationRef)
    private readonly environmentInjector = inject(EnvironmentInjector)

    open(type: typeof ConfirmDialog | typeof LoginDialog) {
        const hostElement = document.body.appendChild(document.createElement('div'))
        const { environmentInjector } = this
        this.application.attachView(createComponent<unknown>(type, { hostElement, environmentInjector }).hostView)
    }
}

@Component({ selector: 'plain-child', template: `<button (click)="nothing()">Undecorated</button>` })
export class PlainChild {
    nothing() { }
}

@Component({
    selector: 'orders-page',
    imports: [PlainChild],
    template: `
        <button (click)="ask()">Ask</button><button (click)="login()">Needs login</button>
        <button (click)="foreign()">Foreign</button><button (click)="price()">Price</button><plain-child />`
})
@flow('manage orders', { name: 'OrdersPage' })
export class OrdersPage {
    private readonly dialogs = inject(Dialogs)
    private readonly http = inject(HttpClient)

    @loggedMethod()
    async ask() {
        await wait(1)
        this.dialogs.open(ConfirmDialog)
    }

    @loggedMethod() login() { this.dialogs.open(LoginDialog) }

    @loggedMethod()
    async foreign() {
        await firstValueFrom(this.http.post(`${FOREIGN}/other`, { code: 'secret-code' }))
    }

    @loggedMethod() price() { return price(2) }
}

const price = traced('prices.calculate', (count: number) => count * 21)

/** Not decorated, with a resource of its own, as an image that needs the login */
@Component({ selector: 'plain-image', template: `<i>{{ picture.value()?.length }}</i>` })
export class PlainImage {
    private readonly http = inject(HttpClient)
    protected readonly picture = resource({
        loader: () => firstValueFrom(this.http.get<string[]>(`${API}/api/list/picture`))
    })
}

/** Not decorated, wraps a button as a design system does */
@Component({ selector: 'app-button', template: `<button type="submit" (click)="nothing()"><ng-content /></button>` })
export class WrappedButton {
    protected nothing() { }
}

/** A flow inside another one */
@Component({
    selector: 'reply-form', imports: [ReactiveFormsModule, WrappedButton],
    template: `<form (ngSubmit)="send()" [formGroup]="form"><p (click)="nothing()">Your turn</p>
        <label>Reply <input formControlName="text"></label><app-button>Reply now</app-button></form>`
})
@flow('write a reply', { name: 'ReplyForm' })
export class ReplyForm implements OnInit {
    private readonly http = inject(HttpClient)
    protected readonly form = new FormGroup({ text: new FormControl('', { nonNullable: true }) })

    @loggedMethod() ngOnInit() { }

    @loggedMethod('sends the reply', { endsFlow: true })
    async send() {
        await firstValueFrom(this.http.post(`${API}/api/post/1/comment`, this.form.getRawValue()))
        this.form.reset()
    }

    protected nothing() { }
}

@Component({
    selector: 'article-page', imports: [PlainImage, ReplyForm],
    template: `<button (click)="like()">Like</button><plain-image /><reply-form />`
})
@flow('read an article', { name: 'ArticlePage' })
export class ArticlePage {
    @loggedMethod() like() { }
}

@Component({ selector: 'plain-page', template: `<button (click)="hello()">Hello</button>` })
export class PlainPage {
    hello() { }
}

@Component({
    selector: 'app-root', imports: [RouterOutlet, RouterLink],
    template: `
        <nav>
            <a routerLink="/plain">Plain</a> <a routerLink="/filter">Filter</a> <a routerLink="/article">Article</a>
        </nav>
        <router-outlet />`
})
export class App { }
