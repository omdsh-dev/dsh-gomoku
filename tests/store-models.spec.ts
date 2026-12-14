import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

beforeEach(() => {
  vi.resetModules()
  vi.stubGlobal('window', { setTimeout, clearTimeout })
})
afterEach(() => { vi.unstubAllGlobals() })

describe('model catalog defaults', () => {
  it('skips credential-gated groups that advertise no models', async () => {
    const fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        groups: [
          { provider: 'locked', displayName: 'Locked', models: [] },
          { provider: 'deepseek-official', displayName: 'DeepSeek', models: [{ id: 'deepseek-v4-flash', name: 'DeepSeek V4 Flash' }] },
        ],
        failures: [],
      }),
    })
    vi.stubGlobal('fetch', fetch)
    const store = await import('../src/client/store.ts')
    store.loadModels()
    await vi.waitFor(() => expect(store.getSnapshot().settings.groups).toHaveLength(2))
    expect(fetch).toHaveBeenCalledWith('/plugins/gomoku/models')
    expect(store.getSnapshot().settings.blackModel).toEqual({ provider: 'deepseek-official', model: 'deepseek-v4-flash' })
    expect(store.getSnapshot().settings.whiteModel).toEqual({ provider: 'deepseek-official', model: 'deepseek-v4-flash' })
  })

  it('leaves the selection unset when no group advertises models', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ groups: [{ provider: 'locked', displayName: 'Locked', models: [] }] }),
    }))
    const store = await import('../src/client/store.ts')
    store.loadModels()
    await vi.waitFor(() => expect(store.getSnapshot().settings.groups).toHaveLength(1))
    expect(store.getSnapshot().settings.blackModel).toEqual({ provider: undefined, model: undefined })
    expect(store.getSnapshot().settings.whiteModel).toEqual({ provider: undefined, model: undefined })
  })
})
