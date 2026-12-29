import { HttpInterceptorFn, provideHttpClient, withFetch, withInterceptors } from '@angular/common/http'
import { bootstrapApplication } from '@angular/platform-browser'
import { provideRouter } from '@angular/router'
import { flowStoryInterceptor, provideFlowStory } from '@flowstory/angular'
import { API } from './api'
import { App, CommentsPage, OrdersPage, PlainPage, PostFilter, PostForm } from './pages'

const loginInterceptor: HttpInterceptorFn = (request, next) =>
    next(request.url.startsWith(API) ? request.clone({ setHeaders: { Authorization: 'Bearer abc' } }) : request)

const settings = new URLSearchParams(location.search)
if (settings.has('noDatabase')) {
    Object.defineProperty(window, 'indexedDB', { get: () => { throw new Error('blocked') } })
}

bootstrapApplication(App, {
    providers: [
        provideFlowStory({ app: 'test-web', enabled: !settings.has('off'), backends: [API] }),
        provideHttpClient(withFetch(), withInterceptors([loginInterceptor, flowStoryInterceptor])),
        provideRouter([
            { path: 'post', component: PostForm },
            { path: 'comments', component: CommentsPage },
            { path: 'filter', component: PostFilter },
            { path: 'orders', component: OrdersPage },
            { path: 'plain', component: PlainPage }
        ])
    ]
}).catch(error => console.error(error))
