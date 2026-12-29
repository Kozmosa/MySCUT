import { Capacitor } from '@capacitor/core'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { TouchEvent } from 'react'
import { message } from 'antd'
import { useLocation, useNavigate } from 'react-router-dom'
import { SinglePendingOperation } from '../../../core/async/singlePendingOperation'
import { resolveBackPath } from '../../../core/navigation/appBack'
import { parseScutScheduleHtml } from '../../../core/schedule/importScutHtml'
import {
  getActiveScheduleSemesterStartDate,
  saveScheduleDataWithOptions,
} from '../../../core/schedule/storage'
import { resolveScheduleImportThemePreset } from '../../../core/schedule/themePresets'
import { getScheduleThemeId } from '../../../core/schedule/themeStorage'
import { DEFAULT_TIME_SLOT, saveSemesterStartDate } from '../../../core/scheduleSettings'
import {
  closeActiveWebView,
  dispatchTouchEvent,
  goBackInActiveWebView,
  hideActiveWebView,
  openScutJwWebView,
  reloadActiveWebView,
  updateActiveWebViewDimensions,
  type ScutJwWebViewSession,
} from '../../../platform/capacitor/scutJwWebView'
import { logScutJwImportDiagnostic } from '../../../platform/capacitor/scutJwImportDiagnostics'
import { getStatusBarHeight } from '../../../platform/capacitor/getStatusBarHeight'
import { CircleIconButton } from '../../../components/buttons/CircleIconButton'
import { CloseOutlined, LeftOutlined, ReloadOutlined } from '@ant-design/icons'
import {
  getPreferredGlobalThemeMode,
  resolveGlobalThemeMode,
} from '../../../core/theme/globalThemeStorage'
import { registerHardwareBackButtonHandler } from '../../../platform/capacitor/useHardwareBackButton'

type WebViewLocationState = {
  url?: string
}

const PROGRESS_BAR_FADE_OUT_DELAY = 180
const IMPORT_START_DATE_REMINDER_KEY = 'schedule-import-start-date-reminder'
const SUCCESSFUL_IMPORT_MESSAGE_KEY = 'schedule-import-successful-message'

function ScutJwWebViewPage() {
  const navigate = useNavigate()
  const location = useLocation()

  const [messageApi, contextHolder] = message.useMessage()

  const webViewSessionRef = useRef<ScutJwWebViewSession | null>(null)
  const importOperationRef = useRef(new SinglePendingOperation())

  const targetUrl = (location.state as WebViewLocationState | null)?.url
  const isAndroidNative = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'

  const statusBarHeightRef = useRef(0)
  const navbarHeightRef = useRef(0)
  const navbarRef = useRef<HTMLDivElement | null>(null)
  const [isReloading, setIsReloading] = useState(false)
  const [isGoingBack, setIsGoingBack] = useState(false)
  const [loadingProgress, setLoadingProgress] = useState(0)
  const backHandlerRef = useRef<() => Promise<boolean>>(() => Promise.resolve(false))

  const importScheduleFromHtml = useCallback(
    async (htmlText: string) => {
      const result = await importOperationRef.current.run(async () => {
        try {
          logScutJwImportDiagnostic({
            stage: 'parse-started',
            targetUrl,
            responseLength: htmlText.length,
          })
          const fallbackSemesterStartDate = getActiveScheduleSemesterStartDate()
          const scheduleData = parseScutScheduleHtml(htmlText, { fallbackSemesterStartDate })
          const courseCount = scheduleData.courses.length
          const lessonCount = scheduleData.lessons.length
          logScutJwImportDiagnostic({
            stage: 'parse-completed',
            targetUrl,
            responseLength: htmlText.length,
            courseCount,
            lessonCount,
          })
          const themePreset = resolveScheduleImportThemePreset(getScheduleThemeId())
          const nextSemesterStartDate = scheduleData.table.startDate || fallbackSemesterStartDate
          logScutJwImportDiagnostic({
            stage: 'save-started',
            targetUrl,
            courseCount,
            lessonCount,
          })
          const saveResult = await saveScheduleDataWithOptions(scheduleData, {
            themeId: themePreset.id,
            timeSlotPresetId: DEFAULT_TIME_SLOT,
            semesterStartDate: nextSemesterStartDate,
            preferredName: scheduleData.table.name,
            setActive: true,
          })

          if (!saveResult.ok) {
            throw new Error('课表保存失败，请稍后重试')
          }

          logScutJwImportDiagnostic({
            stage: 'save-completed',
            targetUrl,
            courseCount,
            lessonCount,
          })
          saveSemesterStartDate(saveResult.schedule.semesterStartDate)

          const activeSession = webViewSessionRef.current
          webViewSessionRef.current = null
          if (activeSession) {
            try {
              await activeSession.close()
            } catch {
              logScutJwImportDiagnostic({
                stage: 'session-close-failed',
                targetUrl,
              })
            }
          }

          // Necessary to hide WebView, or navigation won't work!
          void hideActiveWebView()

          try {
            sessionStorage.setItem(IMPORT_START_DATE_REMINDER_KEY, '1')
            sessionStorage.setItem(
              SUCCESSFUL_IMPORT_MESSAGE_KEY,
              `华工教务课表导入成功，已按当前主题“${themePreset.name}”上色`,
            )
          } catch {
            // no-op: storage may be unavailable in some environments
          }

          navigate('/courses', { replace: true })
        } catch (error) {
          const errorMessage = error instanceof Error ? error.message : '华工教务课表导入失败'
          logScutJwImportDiagnostic({
            stage: 'import-failed',
            targetUrl,
          })
          messageApi.error(errorMessage)
        }
      })

      if (!result.started) {
        logScutJwImportDiagnostic({
          stage: 'duplicate-import-ignored',
          targetUrl,
        })
      }
    },
    [importOperationRef, messageApi, navigate, targetUrl],
  )

  const handleTouch = async (event: TouchEvent<HTMLElement>) => {
    const touch =
      event.type === 'touchend' || event.type === 'touchcancel'
        ? event.changedTouches[0]
        : event.touches[0]

    if (!touch || !statusBarHeightRef.current) {
      return
    }

    if (touch.clientY <= statusBarHeightRef.current + navbarHeightRef.current) {
      return
    }

    event.preventDefault()

    void dispatchTouchEvent({
      type: event.type as 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel',
      x: touch.clientX,
      y: touch.clientY - navbarHeightRef.current,
    }).catch((error: unknown) => {
      console.error('[ScutJwImport] Failed to dispatch touch event:', error)
    })
  }

  useLayoutEffect(() => {
    if (!navbarRef.current) {
      return
    }

    navbarHeightRef.current = navbarRef.current.getBoundingClientRect().height
  }, [])

  useEffect(() => {
    if (!isAndroidNative || !targetUrl) {
      return
    }

    // Handle WebView dimensions on resize and scroll events, to ensure the WebView is always correctly positioned below the navbar and status bar.
    // Attempted fix for some certain input methods.
    const updateWebViewDimensions = () => {
      const top = Math.floor(navbarHeightRef.current) - statusBarHeightRef.current
      void updateActiveWebViewDimensions(top).catch(() => undefined)
    }
    const viewport = window.visualViewport

    window.addEventListener('resize', updateWebViewDimensions)
    viewport?.addEventListener('resize', updateWebViewDimensions)
    viewport?.addEventListener('scroll', updateWebViewDimensions)

    return () => {
      window.removeEventListener('resize', updateWebViewDimensions)
      viewport?.removeEventListener('resize', updateWebViewDimensions)
      viewport?.removeEventListener('scroll', updateWebViewDimensions)
    }
  }, [isAndroidNative, targetUrl])

  useEffect(() => {
    const restoreBackground = () => {
      const isDarkMode = resolveGlobalThemeMode(getPreferredGlobalThemeMode()) === 'dark'

      if (isDarkMode) {
        if (!document.documentElement.classList.contains('dark')) {
          document.documentElement.classList.add('dark')
        }
        document.documentElement.style.colorScheme = 'dark'
      } else {
        document.documentElement.style.colorScheme = ''
      }

      document.body.style.backgroundColor = ''
    }

    // Fallback to no listeners if matchMedia is not supported
    if (typeof window.matchMedia !== 'function') {
      if (document.documentElement.classList.contains('dark')) {
        document.documentElement.classList.remove('dark')
      }
      document.documentElement.style.colorScheme = ''
      document.body.style.backgroundColor = 'transparent'

      return () => {
        restoreBackground()
      }
    }

    // Add a listener for dark mode to set body transparent
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)')
    const handler = (e: MediaQueryListEvent | MediaQueryList) => {
      if (e.matches) {
        document.documentElement.classList.remove('dark')
      }
      document.documentElement.style.colorScheme = ''
      document.body.style.backgroundColor = 'transparent'
    }
    mediaQuery.addEventListener('change', handler)

    // Set body transparent after mounted
    handler(mediaQuery)

    return () => {
      // Restore background
      restoreBackground()

      // Remove dark mode listener
      mediaQuery.removeEventListener('change', handler)
    }
  }, [])

  useEffect(() => {
    if (!isAndroidNative || !targetUrl) {
      return
    }

    let isCancelled = false

    getStatusBarHeight()
      .then((value) => {
        statusBarHeightRef.current = value
      })
      .then(() => {
        openScutJwWebView({
          url: targetUrl,
          onClose: () => {
            if (isCancelled) {
              return
            }

            webViewSessionRef.current = null
            navigate('/mine/import-scut-jw', { replace: true })
          },
          onError: (error) => {
            if (isCancelled) {
              return
            }

            messageApi.error(error.message)
          },
          onHtmlCaptured: importScheduleFromHtml,
          onBrowserPageLoadStart: () => {
            setLoadingProgress(0)
            setIsReloading(true)
            setIsGoingBack(true)
          },
          onBrowserPageLoadProgress: (event) => {
            setLoadingProgress(Math.min(Math.max(event.progress ?? 0, 0), 1))
          },
          onBrowserPageLoaded: () => {
            setLoadingProgress(1)
            setIsReloading(false)
            setIsGoingBack(false)
            window.setTimeout(() => {
              setLoadingProgress(0)
            }, PROGRESS_BAR_FADE_OUT_DELAY)
          },
          top: Math.floor(navbarHeightRef.current) - statusBarHeightRef.current,
        })
          .then((session) => {
            if (isCancelled) {
              void session.close().catch(() => {
                logScutJwImportDiagnostic({
                  stage: 'cancelled-session-close-failed',
                  targetUrl,
                })
              })
              return
            }

            webViewSessionRef.current = session

            void updateActiveWebViewDimensions(
              Math.floor(navbarHeightRef.current) - statusBarHeightRef.current,
            ).catch(() => undefined)
          })
          .catch(() => {
            if (isCancelled) {
              return
            }

            messageApi.error('无法打开教务系统页面，请检查网络和访问地址后重试')
            navigate('/mine/import-scut-jw', { replace: true })
          })
      })

    return () => {
      isCancelled = true

      const activeSession = webViewSessionRef.current
      webViewSessionRef.current = null
      if (activeSession) {
        void activeSession.close().catch(() => {
          logScutJwImportDiagnostic({
            stage: 'unmounted-session-close-failed',
            targetUrl,
          })
        })
      }

      void closeActiveWebView()
    }
  }, [importScheduleFromHtml, isAndroidNative, messageApi, navigate, targetUrl])

  const handleClose = useCallback(async () => {
    await closeActiveWebView()
    navigate(resolveBackPath(location.pathname), { replace: true })
  }, [location.pathname, navigate])

  const handleBack = useCallback(async (): Promise<boolean> => {
    if (isGoingBack || isReloading) {
      return true
    }

    try {
      const result = await goBackInActiveWebView()
      if (result?.canGoBack) {
        setIsGoingBack(true)
        return true
      }
    } catch {
      // Fall back to closing the screen if the WebView cannot answer the back request.
    }

    await handleClose()
    return true
  }, [handleClose, isGoingBack, isReloading])

  const handleReload = async () => {
    if (isReloading || isGoingBack) {
      return
    }

    setIsReloading(true)
    await reloadActiveWebView()
  }

  backHandlerRef.current = handleBack

  useEffect(() => {
    if (!isAndroidNative || !targetUrl) {
      return
    }

    return registerHardwareBackButtonHandler(() => backHandlerRef.current())
  }, [isAndroidNative, targetUrl])

  return (
    <section
      className="scut-jw-webview-page"
      onTouchCancel={handleTouch}
      onTouchEnd={handleTouch}
      onTouchMove={handleTouch}
      onTouchStart={handleTouch}
    >
      {contextHolder}

      <header ref={navbarRef} className="scut-jw-webview-navbar">
        <div className="scut-jw-webview-nav-group scut-jw-webview-nav-left">
          <CircleIconButton ariaLabel="关闭页面" icon={<CloseOutlined />} onClick={handleClose} />
        </div>

        <p className="scut-jw-webview-nav-title">从教务系统导入课表</p>

        <div className="scut-jw-webview-nav-group scut-jw-webview-nav-right">
          <CircleIconButton
            ariaLabel="返回上一页"
            icon={<LeftOutlined />}
            disabled={isGoingBack || isReloading}
            onClick={handleBack}
          />
          <CircleIconButton
            ariaLabel="刷新页面"
            icon={<ReloadOutlined />}
            disabled={isReloading || isGoingBack}
            onClick={handleReload}
          />
        </div>

        <div className="scut-jw-webview-progress-track" aria-hidden="true">
          <div
            className="scut-jw-webview-progress-bar"
            style={{ width: `${Math.max(0, Math.min(100, loadingProgress * 100))}%` }}
          />
        </div>
      </header>
    </section>
  )
}

export default ScutJwWebViewPage
