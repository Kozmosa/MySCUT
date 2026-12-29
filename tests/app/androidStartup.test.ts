// @vitest-environment jsdom
import { act, createElement, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import AppRoutes from '../../src/app/routes'

const { contentReady, courseModule, finishLoading } = vi.hoisted(() => {
  let finishLoading!: () => void
  const courseModule = new Promise<{ default: () => string }>((resolve) => {
    finishLoading = () => resolve({ default: () => 'TEST-COURSES' })
  })
  return { contentReady: vi.fn().mockResolvedValue(undefined), courseModule, finishLoading }
})

vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => 'android' },
  registerPlugin: () => ({ contentReady }),
}))
vi.mock('../../src/features/courses/CoursesPage', () => courseModule)

it('waits through the redirect and lazy route and releases the Android splash only once', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const container = document.createElement('div')
  const root = createRoot(container)
  vi.stubEnv('VITE_TARGET_PLATFORM', 'android')
  document.documentElement.dataset.androidStartup = ''
  try {
    await act(async () => {
      root.render(
        createElement(
          StrictMode,
          null,
          createElement(MemoryRouter, null, createElement(AppRoutes)),
        ),
      )
    })
    expect(container.textContent).toContain('正在打开页面')
    expect(contentReady).not.toHaveBeenCalled()
    await act(async () => {
      finishLoading()
      await vi.dynamicImportSettled()
    })
    expect(container.textContent).toBe('TEST-COURSES')
    expect(contentReady).toHaveBeenCalledOnce()
    expect(document.documentElement.hasAttribute('data-android-startup')).toBe(false)
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllEnvs()
    delete document.documentElement.dataset.androidStartup
  }
})
