import '@angular/compiler'
import { HttpRequest, HttpResponse } from '@angular/common/http'
import { of } from 'rxjs'
import { expect, it } from 'vitest'
import { isEnabled } from '../core/config'
import { loggedMethod } from './decorators'
import { flowStoryInterceptor } from './interceptor'
import { provideFlowStory } from './provide'

it('should stay off on a server, where there is no window', () => {
    class Service { @loggedMethod() twice(count: number) { return count * 2 } }
    provideFlowStory({ app: 'server', enabled: true })
    expect(isEnabled()).to.equal(false)
    expect(new Service().twice(2)).to.equal(4)
    const request = new HttpRequest('GET', '/api')
    flowStoryInterceptor(request, next => {
        expect(next).to.equal(request)
        return of(new HttpResponse())
    }).subscribe()
})
