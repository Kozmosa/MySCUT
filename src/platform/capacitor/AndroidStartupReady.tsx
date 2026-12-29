import { Capacitor, registerPlugin } from '@capacitor/core'
import { useEffect } from 'react'

const startup = registerPlugin<{ contentReady(): Promise<void> }>('AppStartup')

// Mounted inside Suspense: neither the initial redirect nor a loading fallback
// is a usable screen. The recovery view can also release the splash.
export function AndroidStartupReady() {
  useEffect(() => {
    const { dataset } = document.documentElement
    if (dataset.androidStartup === undefined || Capacitor.getPlatform() !== 'android') {
      return
    }
    delete dataset.androidStartup
    void startup.contentReady().catch((error) => {
      console.warn('Could not dismiss the Android startup screen', error)
    })
  }, [])

  return null
}
