import { describe, expect, it, vi } from 'vitest'
import { registerAppShell } from './index.js'

const marked = {
  querySelector: (selector: string) =>
    selector === 'meta[name="tricc-app-shell"]'
      ? ({ getAttribute: () => 'sw.js' } as unknown as Element)
      : null,
}
const unmarked = { querySelector: () => null }

describe('registerAppShell', () => {
  it('registers sw.js at the base path of a marked build', async () => {
    const register = vi.fn(async () => ({}) as ServiceWorkerRegistration)
    await registerAppShell('/tricc-frontend/', {
      navigator: { serviceWorker: { register } },
      document: marked,
    })
    expect(register).toHaveBeenCalledWith('/tricc-frontend/sw.js', { scope: '/tricc-frontend/' })
  })

  it('does nothing in dev (no mark) or without service workers', async () => {
    const register = vi.fn()
    expect(
      await registerAppShell('/', {
        navigator: { serviceWorker: { register } },
        document: unmarked,
      }),
    ).toBeUndefined()
    expect(await registerAppShell('/', { navigator: {}, document: marked })).toBeUndefined()
    expect(register).not.toHaveBeenCalled()
  })

  it('never throws when the browser refuses', async () => {
    const register = vi.fn(async () => {
      throw new Error('insecure')
    })
    expect(
      await registerAppShell('/', { navigator: { serviceWorker: { register } }, document: marked }),
    ).toBeUndefined()
  })
})
