import { HttpClient, httpResource } from '@angular/common/http'
import { Injectable, computed, inject, resource, signal } from '@angular/core'
import { loggedClass, loggedMethod } from '@flowstory/angular'
import { firstValueFrom, map } from 'rxjs'

/** Set by the server that delivers the page */
export const { API, FOREIGN } = window as unknown as { API: string, FOREIGN: string }

@Injectable({ providedIn: 'root' })
@loggedClass({ name: 'ListsService', description: 'loads lists of values' })
export class ListsService {
    private readonly http = inject(HttpClient)

    @loggedMethod('loads one list')
    load(name: string) {
        return this.http.get<string[]>(`${API}/api/list/${name}`).pipe(map(list => list))
    }
}

/** A class with a private field of the language, which a proxy can not read */
@Injectable({ providedIn: 'root' })
@loggedClass({ name: 'ImageService' })
export class ImageService {
    readonly #http = inject(HttpClient)
    #count = 0

    @loggedMethod('uploads an image')
    async upload(name: string, ms: number): Promise<{ id: string }> {
        this.#count++
        return firstValueFrom(this.#http.post<{ id: string }>(`${API}/api/image/${name}?ms=${ms}`, { name }))
    }
}

/** Nothing in it is decorated */
@Injectable({ providedIn: 'root' })
export class PlainService {
    private readonly lists = inject(ListsService)

    check(name: string) {
        return firstValueFrom(this.lists.load(name))
    }

    cold(name: string) {
        return this.lists.load(name)
    }
}

@Injectable({ providedIn: 'root' })
@loggedClass({ name: 'PostsApi' })
export class PostsApi {
    private readonly http = inject(HttpClient)

    @loggedMethod('saves the post')
    async save(post: object): Promise<{ id: string }> {
        return firstValueFrom(this.http.post<{ id: string }>(`${API}/api/post`, post))
    }
}

/** Private signals, a computed between, and methods without decorators */
@Injectable({ providedIn: 'root' })
@loggedClass({ name: 'PagedService' })
export class PagedService {
    private readonly http = inject(HttpClient)
    private readonly offset = signal(0)
    private readonly query = computed(() => ({ page: this.offset() / 10 }))
    readonly list = resource({
        params: () => this.query(),
        loader: ({ params }) => firstValueFrom(this.http.get<string[]>(`${API}/api/list/page${params.page}`))
    })
    readonly size = httpResource<string[]>(() => `${API}/api/list/size${this.offset()}`)

    next(): void {
        this.offset.update(offset => offset + 10)
    }
}
