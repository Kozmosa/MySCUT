import {
  type CSSProperties,
  type ReactNode,
  type TouchEvent,
  type TransitionEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  CaretDownFilled,
  CloseOutlined,
  EditOutlined,
  LeftOutlined,
  PlusOutlined,
  RightOutlined,
  SettingOutlined,
} from '@ant-design/icons'
import { Dropdown, Input, Modal, message } from 'antd'
import { useLocation, useNavigate } from 'react-router-dom'
import { TransparentIconButton } from '../../components/buttons/TransparentIconButton'
import { SinglePendingOperation } from '../../core/async/singlePendingOperation'
import {
  ANIMATED_BACK_EVENT,
  type AnimatedBackRequestDetail,
} from '../../core/navigation/animatedBack'
import { resolveBackPath } from '../../core/navigation/appBack'
import {
  clearIntersectionPreviewPayload,
  loadIntersectionPreviewPayload,
} from '../../core/schedule/intersectionPreview'
import {
  buildWeekScheduleRenderData,
  createEmptyWeekScheduleRenderData,
  getCellCourses,
  getCellRowSpan,
  isCellCovered,
  type WeekScheduleRenderData,
} from '../../core/schedule/selectors'
import { getAutoSimplifyScheduleHintEnabled } from '../../core/schedule/displaySettings'
import {
  simplifyCourseName,
  simplifyRoomText,
  simplifyTeacherText,
} from '../../core/schedule/displayTextSimplifier'
import {
  listSavedSchedules,
  getActiveScheduleSemesterStartDate,
  loadActiveScheduleEntry,
  saveScheduleDataWithOptions,
} from '../../core/schedule/storage'
import { resolveScheduleTimeSlotsByPreset } from '../../core/schedule/timeSlotPresets'
import { getScheduleThemePreset } from '../../core/schedule/themeStorage'
import type { ScheduleThemePreset } from '../../core/schedule/themePresets'
import type {
  ScheduleLesson,
  TimeSlotPresetId,
  WakeupTimeSlot,
  WeekCellCourse,
} from '../../core/schedule/types'
import {
  clampScheduleWeek,
  clearRememberedScheduleWeek,
  getScheduleLessonDayForColumn,
  getScheduleWeekdayOffset,
  getScheduleWeekNumber,
  getScheduleWeekStartDate,
  hasScheduleStarted,
  rememberScheduleWeek,
  resolveInitialScheduleWeekView,
} from '../../core/schedule/weekNavigation'
import { DEFAULT_TIME_SLOT } from '../../core/scheduleSettings'
import { useBackDismiss } from '../../platform/capacitor/useBackDismiss'
import { syncAndroidCourseWidgetSchedule } from '../../platform/capacitor/courseWidgetSchedule'
import { QmuiModal, QmuiWheelPicker } from '../../qmui'
import ReturnToCurrentWeekButton from './ReturnToCurrentWeekButton'
import CoursesFirstUseGuide, { shouldShowCoursesFirstUseGuide } from './CoursesFirstUseGuide'
import { APP_ROUTE_PATHS } from '../../app/routePaths'

const WEEKDAY_LABELS = ['一', '二', '三', '四', '五', '六', '日']
const MAX_LESSON_COUNT = 12
const TIME_PLACEHOLDER = '--:--'
const SCROLL_HINT_THRESHOLD = 2
const PRELOAD_WEEK_RADIUS = 3
const SWIPE_TRANSITION_FALLBACK_MS = 400
const RETURN_WEEK_ANIMATION_MS = 240
const EMPTY_WEEK_RENDER_DATA = createEmptyWeekScheduleRenderData()
const INTERSECTION_PREVIEW_PATH = '/courses/intersection-preview'
const IMPORT_START_DATE_REMINDER_KEY = 'schedule-import-start-date-reminder'
const SUCCESSFUL_IMPORT_MESSAGE_KEY = 'schedule-import-successful-message'

type LessonTime = {
  startTime: string
  endTime: string
}

type ScheduleScrollPaneProps = {
  children: ReactNode
}

function ScheduleScrollPane({ children }: ScheduleScrollPaneProps) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const [showTopHint, setShowTopHint] = useState(false)
  const [showBottomHint, setShowBottomHint] = useState(false)
  const [topOcclusion, setTopOcclusion] = useState(0)
  const [bottomOcclusion, setBottomOcclusion] = useState(0)

  const getTopOcclusion = (element: HTMLDivElement) => {
    const topHeader = document.querySelector<HTMLElement>('.courses-header')
    if (!topHeader) {
      return 0
    }

    const elementRect = element.getBoundingClientRect()
    const headerRect = topHeader.getBoundingClientRect()
    const overlap =
      Math.min(elementRect.bottom, headerRect.bottom) - Math.max(elementRect.top, headerRect.top)

    return Math.max(0, overlap)
  }

  const getBottomOcclusion = (element: HTMLDivElement) => {
    const bottomNav = document.querySelector<HTMLElement>('.app-tabbar')
    if (!bottomNav) {
      return 0
    }

    const elementRect = element.getBoundingClientRect()
    const navRect = bottomNav.getBoundingClientRect()
    const overlap =
      Math.min(elementRect.bottom, navRect.bottom) - Math.max(elementRect.top, navRect.top)

    return Math.max(0, overlap)
  }

  const updateHintVisibility = useCallback(() => {
    const element = scrollRef.current
    if (!element) {
      return
    }

    const topOcclusion = getTopOcclusion(element)
    const bottomOcclusion = getBottomOcclusion(element)
    setTopOcclusion(topOcclusion)
    setBottomOcclusion(bottomOcclusion)

    const effectiveTop = element.scrollTop + topOcclusion
    const effectiveBottom = element.scrollTop + element.clientHeight - bottomOcclusion

    const scrollRect = element.getBoundingClientRect()
    const courseCards = Array.from(element.querySelectorAll<HTMLElement>('.course-card'))

    if (courseCards.length === 0) {
      setShowTopHint(false)
      setShowBottomHint(false)
      return
    }

    let hasTopCourse = false
    let hasBottomCourse = false

    for (const card of courseCards) {
      const cardRect = card.getBoundingClientRect()
      const cardTop = cardRect.top - scrollRect.top + element.scrollTop
      const cardBottom = cardRect.bottom - scrollRect.top + element.scrollTop

      if (cardTop < effectiveTop - SCROLL_HINT_THRESHOLD) {
        hasTopCourse = true
      }

      if (cardBottom > effectiveBottom + SCROLL_HINT_THRESHOLD) {
        hasBottomCourse = true
      }

      if (hasTopCourse && hasBottomCourse) {
        break
      }
    }

    setShowTopHint(hasTopCourse)
    setShowBottomHint(hasBottomCourse)
  }, [])

  const handleScroll = useCallback(() => {
    updateHintVisibility()
  }, [updateHintVisibility])

  useEffect(() => {
    updateHintVisibility()

    const element = scrollRef.current
    if (!element) {
      return
    }

    const handleResize = () => {
      updateHintVisibility()
    }

    window.addEventListener('resize', handleResize)

    if (typeof ResizeObserver === 'undefined') {
      return () => {
        window.removeEventListener('resize', handleResize)
      }
    }

    const bottomNav = document.querySelector<HTMLElement>('.app-tabbar')
    const topHeader = document.querySelector<HTMLElement>('.courses-header')

    const resizeObserver = new ResizeObserver(() => {
      updateHintVisibility()
    })

    resizeObserver.observe(element)
    if (bottomNav) {
      resizeObserver.observe(bottomNav)
    }
    if (topHeader) {
      resizeObserver.observe(topHeader)
    }

    return () => {
      window.removeEventListener('resize', handleResize)
      resizeObserver.disconnect()
    }
  }, [children, updateHintVisibility])

  return (
    <div className="schedule-scroll-pane">
      {showTopHint && (
        <div
          className="schedule-scroll-hint schedule-scroll-hint--top"
          style={{ top: `${topOcclusion + 54}px` }}
        >
          上方还有课程哦
        </div>
      )}

      <div ref={scrollRef} className="schedule-scroll-area" onScroll={handleScroll}>
        {children}
      </div>

      {showBottomHint && (
        <div
          className="schedule-scroll-hint schedule-scroll-hint--bottom"
          style={{ bottom: `${bottomOcclusion + 8}px` }}
        >
          下方还有课程哦
        </div>
      )}
    </div>
  )
}

function addDays(baseDate: Date, days: number) {
  return new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate() + days)
}

function formatMonthDay(date: Date) {
  const month = `${date.getMonth() + 1}`.padStart(2, '0')
  const day = `${date.getDate()}`.padStart(2, '0')
  return `${month}/${day}`
}

function formatMonthLabel(date: Date) {
  return `${date.getMonth() + 1}月`
}

function formatTimeText(timeText: string) {
  const match = timeText.trim().match(/^(\d{1,2}):(\d{2})$/)
  if (!match) {
    return TIME_PLACEHOLDER
  }

  return `${Number.parseInt(match[1], 10)}:${match[2]}`
}

function formatCourseCredit(credit: number) {
  if (!Number.isFinite(credit) || credit <= 0) {
    return '-'
  }

  return `${credit}`
}

function getWeekdayDateLabels(startDateText: string, weekNumber: number) {
  const weekStartDate = getScheduleWeekStartDate(startDateText, weekNumber)
  if (!weekStartDate) {
    return WEEKDAY_LABELS.map(() => '--/--')
  }

  return WEEKDAY_LABELS.map((_, index) => formatMonthDay(addDays(weekStartDate, index)))
}

function getCurrentWeekdayIndex(startDateText: string, weekNumber: number, currentDate: Date) {
  const weekStartDate = getScheduleWeekStartDate(startDateText, weekNumber)
  if (!weekStartDate) {
    return -1
  }

  return WEEKDAY_LABELS.findIndex((_, index) => {
    const date = addDays(weekStartDate, index)
    return (
      date.getFullYear() === currentDate.getFullYear() &&
      date.getMonth() === currentDate.getMonth() &&
      date.getDate() === currentDate.getDate()
    )
  })
}

function getWeekMonthLabel(startDateText: string, weekNumber: number, fallbackDate: Date) {
  const weekStartDate = getScheduleWeekStartDate(startDateText, weekNumber)
  if (!weekStartDate) {
    return formatMonthLabel(fallbackDate)
  }

  return formatMonthLabel(weekStartDate)
}

function getScheduleLessonCount(
  lessonCountFromTable: number,
  timeSlots: WakeupTimeSlot[],
  lessons: ScheduleLesson[],
) {
  const maxNodeInTimeSlots = timeSlots.reduce((max, slot) => Math.max(max, slot.node), 0)
  const maxNodeInLessons = lessons.reduce((max, lesson) => Math.max(max, lesson.endNode), 0)
  const maxNode = Math.max(lessonCountFromTable, maxNodeInTimeSlots, maxNodeInLessons, 1)

  return Math.min(MAX_LESSON_COUNT, maxNode)
}

function getColorFromWakeup(color: string, fallbackColor: string) {
  if (!color) {
    return fallbackColor
  }

  const value = color.trim()

  if (/^#[0-9a-fA-F]{8}$/.test(value)) {
    const alpha = Number.parseInt(value.slice(1, 3), 16) / 255
    const red = Number.parseInt(value.slice(3, 5), 16)
    const green = Number.parseInt(value.slice(5, 7), 16)
    const blue = Number.parseInt(value.slice(7, 9), 16)
    return `rgba(${red}, ${green}, ${blue}, ${alpha.toFixed(3)})`
  }

  if (/^#[0-9a-fA-F]{6}$/.test(value)) {
    return value
  }

  return fallbackColor
}

function isColorLiteral(colorText: string) {
  const value = colorText.trim()
  return /^#[0-9a-fA-F]{6}$/.test(value) || /^rgba?\(/.test(value)
}

function getCourseCardColor(
  themePreset: ScheduleThemePreset,
  day: number,
  lessonNumber: number,
  courseId: number,
  courseColor: string,
) {
  const fallbackColor =
    themePreset.fallbackColors[(courseId + day + lessonNumber) % themePreset.fallbackColors.length]

  if (themePreset.mode === 'wakeup') {
    return getColorFromWakeup(courseColor, fallbackColor)
  }

  if (isColorLiteral(courseColor)) {
    return courseColor
  }

  if (themePreset.mode === 'preset') {
    return fallbackColor
  }

  return fallbackColor
}

function renderCourseCell(
  themePreset: ScheduleThemePreset,
  autoSimplifyHintEnabled: boolean,
  day: number,
  lessonNumber: number,
  cellCourses: WeekCellCourse[],
  onOpenDetail: (courses: WeekCellCourse[], day: number, node: number) => void,
) {
  if (cellCourses.length === 0) {
    return null
  }

  const firstCourse = cellCourses[0]
  const extraCount = cellCourses.length - 1
  const backgroundColor = getCourseCardColor(
    themePreset,
    day,
    lessonNumber,
    firstCourse.courseId,
    firstCourse.color,
  )
  const cardTextStyle = {
    '--course-text-primary': themePreset.textColorPrimary,
    '--course-text-secondary': themePreset.textColorSecondary,
    '--course-text-badge': themePreset.textColorBadge,
  } as CSSProperties
  const displayCourseName = simplifyCourseName(firstCourse.name)
  const displayRoom = autoSimplifyHintEnabled
    ? simplifyRoomText(firstCourse.room)
    : firstCourse.room
  const displayTeacher = simplifyTeacherText(firstCourse.teacher)
  const isIntersectionCard = firstCourse.lesson.type === 99
  const isRedCard = backgroundColor === '#d4380d'
  const resolvedCardTextStyle = isRedCard
    ? {
        ...cardTextStyle,
        '--course-text-primary': '#ffffff',
        '--course-text-secondary': '#ffffff',
        '--course-text-badge': '#ffffff',
      }
    : cardTextStyle

  return (
    <button
      type="button"
      className="course-card"
      style={{ backgroundColor, ...resolvedCardTextStyle }}
      onClick={() => onOpenDetail(cellCourses, day, lessonNumber)}
    >
      <p className="course-card-name">{displayCourseName}</p>
      {!isIntersectionCard && <p className="course-card-meta">{displayRoom || '-'}</p>}
      {!isIntersectionCard && <p className="course-card-meta">{displayTeacher || '-'}</p>}
      {extraCount > 0 && <span className="course-card-more">+{extraCount}</span>}
    </button>
  )
}

function createSwipeState(
  currentWeek: number,
  maxWeek: number,
  direction: 'prev' | 'next' | null,
  returnTargetWeek: number | null = null,
) {
  const prevWeek =
    returnTargetWeek !== null && returnTargetWeek < currentWeek
      ? returnTargetWeek
      : Math.max(1, currentWeek - 1)
  const nextWeek =
    returnTargetWeek !== null && returnTargetWeek > currentWeek
      ? returnTargetWeek
      : Math.min(maxWeek, currentWeek + 1)

  return {
    prevWeek,
    nextWeek,
    currentWeek,
    trackClassName: direction ? `schedule-swipe-track is-${direction}` : 'schedule-swipe-track',
  }
}

function renderScheduleTable(
  themePreset: ScheduleThemePreset,
  autoSimplifyHintEnabled: boolean,
  weekRenderData: WeekScheduleRenderData,
  lessonIndexes: number[],
  lessonTimes: LessonTime[],
  weekdayLabels: string[],
  weekdayOffset: number,
  weekdayDateLabels: string[],
  currentWeekdayIndex: number,
  monthLabel: string,
  onOpenDetail: (courses: WeekCellCourse[], day: number, node: number) => void,
) {
  return (
    <table className="schedule-table">
      <thead>
        <tr>
          <th scope="col" className="schedule-month-header">
            {monthLabel}
          </th>
          {weekdayLabels.map((weekday, dayIndex) => (
            <th
              key={weekday}
              scope="col"
              className={`schedule-weekday-header ${dayIndex === currentWeekdayIndex ? 'is-today' : ''}`}
              aria-current={dayIndex === currentWeekdayIndex ? 'date' : undefined}
            >
              <span className="schedule-weekday-label">{weekday}</span>
              <span className="schedule-weekday-date">
                {weekdayDateLabels[dayIndex] ?? '--/--'}
              </span>
            </th>
          ))}
        </tr>
      </thead>

      <tbody>
        {lessonIndexes.map((lessonNumber, lessonIndex) => (
          <tr key={lessonNumber}>
            <th scope="row" className="schedule-lesson-header">
              <span className="schedule-lesson-index">{lessonNumber}</span>
              <span className="schedule-lesson-time">
                {lessonTimes[lessonIndex]?.startTime ?? TIME_PLACEHOLDER}
              </span>
              <span className="schedule-lesson-time">
                {lessonTimes[lessonIndex]?.endTime ?? TIME_PLACEHOLDER}
              </span>
            </th>

            {weekdayLabels.map((weekday, dayIndex) => {
              const day = getScheduleLessonDayForColumn(weekdayOffset, dayIndex)
              if (isCellCovered(weekRenderData, day, lessonNumber)) {
                return null
              }

              const cellCourses = getCellCourses(weekRenderData, day, lessonNumber)
              const rowSpan = getCellRowSpan(weekRenderData, day, lessonNumber)

              return (
                <td key={`${lessonNumber}-${weekday}`} className="schedule-cell" rowSpan={rowSpan}>
                  {renderCourseCell(
                    themePreset,
                    autoSimplifyHintEnabled,
                    day,
                    lessonNumber,
                    cellCourses,
                    onOpenDetail,
                  )}
                </td>
              )
            })}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function CoursesPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const [messageApi, contextHolder] = message.useMessage()
  const [swipeDirection, setSwipeDirection] = useState<'prev' | 'next' | null>(null)
  const touchStartXRef = useRef<number | null>(null)
  const touchStartYRef = useRef<number | null>(null)
  const gestureAxisRef = useRef<'undecided' | 'horizontal' | 'vertical'>('undecided')
  const dragOffsetXRef = useRef(0)
  const trackRef = useRef<HTMLDivElement>(null)
  const swipeTransitionTimeoutRef = useRef<number | null>(null)
  const returnWeekAnimationTimeoutRef = useRef<number | null>(null)
  const [isDragging, setIsDragging] = useState(false)
  const [isResetting, setIsResetting] = useState(false)
  const [isAnimating, setIsAnimating] = useState(false)
  const [returnWeekTransition, setReturnWeekTransition] = useState<{
    direction: 'prev' | 'next'
    toWeek: number
  } | null>(null)
  const [isStartDateReminderOpen, setIsStartDateReminderOpen] = useState(false)
  const [isCourseDetailOpen, setIsCourseDetailOpen] = useState(false)
  const [selectedCourses, setSelectedCourses] = useState<WeekCellCourse[]>([])
  const [selectedDay, setSelectedDay] = useState(1)
  const [selectedNode, setSelectedNode] = useState(1)
  const [expandedCourseDetailMap, setExpandedCourseDetailMap] = useState<Record<string, boolean>>(
    {},
  )
  const persistedActiveScheduleEntry = useMemo(() => loadActiveScheduleEntry(), [])
  const savedScheduleCount = useMemo(() => listSavedSchedules().length, [])
  const isIntersectionPreviewMode = location.pathname === INTERSECTION_PREVIEW_PATH
  const intersectionPreviewPayload = isIntersectionPreviewMode
    ? loadIntersectionPreviewPayload()
    : null
  const activeScheduleEntry = isIntersectionPreviewMode
    ? intersectionPreviewPayload
      ? {
          ...persistedActiveScheduleEntry,
          id: 'intersection-preview',
          name: '课表取交集',
          source: 'intersection',
          themeId: persistedActiveScheduleEntry?.themeId ?? 'skyBlue',
          timeSlotPresetId: 'union' as const,
          semesterStartDate:
            persistedActiveScheduleEntry?.semesterStartDate || getActiveScheduleSemesterStartDate(),
          // Preview timestamps intentionally update on each render before the preview is saved.
          createdAt: Date.now(),
          scheduleData: intersectionPreviewPayload.scheduleData,
        }
      : null
    : persistedActiveScheduleEntry
  const scheduleData = activeScheduleEntry?.scheduleData ?? null
  const scheduleTimeSlotPresetId: TimeSlotPresetId =
    activeScheduleEntry?.timeSlotPresetId ?? DEFAULT_TIME_SLOT
  const scheduleThemePreset = useMemo(() => getScheduleThemePreset(), [])
  const autoSimplifyHintEnabled = useMemo(() => getAutoSimplifyScheduleHintEnabled(), [])

  const currentDate = new Date()
  const semesterStartDate =
    activeScheduleEntry?.semesterStartDate || getActiveScheduleSemesterStartDate()
  const scheduleWeekdayOffset = getScheduleWeekdayOffset(semesterStartDate)
  const scheduleWeekdayLabels = useMemo(
    () => [
      ...WEEKDAY_LABELS.slice(scheduleWeekdayOffset),
      ...WEEKDAY_LABELS.slice(0, scheduleWeekdayOffset),
    ],
    [scheduleWeekdayOffset],
  )
  const calendarCurrentWeek = getScheduleWeekNumber(currentDate, semesterStartDate)
  const maxWeek = Math.max(1, scheduleData?.table.maxWeek ?? 1)
  const inferredCurrentWeek = clampScheduleWeek(calendarCurrentWeek, maxWeek)
  const isSemesterNotStarted = !hasScheduleStarted(currentDate, semesterStartDate)
  const isSemesterOver = calendarCurrentWeek > maxWeek

  const semesterStatusText = isSemesterNotStarted
    ? '学期未开始'
    : isSemesterOver
      ? '学期已结束'
      : null

  const scheduleWeekViewId = activeScheduleEntry?.id ?? 'no-active-schedule'
  const [weekView, setWeekView] = useState(() =>
    resolveInitialScheduleWeekView(
      scheduleWeekViewId,
      semesterStartDate,
      inferredCurrentWeek,
      maxWeek,
    ),
  )
  const [isWeekPickerOpen, setIsWeekPickerOpen] = useState(false)
  const [selectedWeekForPicker, setSelectedWeekForPicker] = useState(weekView.week)
  const weekViewContextRef = useRef(`${scheduleWeekViewId}:${semesterStartDate}:${maxWeek}`)
  const currentWeek = weekView.week
  const maxSelectableWeek = maxWeek
  const weekOptions = useMemo(
    () =>
      Array.from({ length: maxSelectableWeek }, (_, index) => ({
        value: index + 1,
        label: `第 ${index + 1} 周`,
      })),
    [maxSelectableWeek],
  )

  const swipeState = useMemo(
    () =>
      createSwipeState(currentWeek, maxWeek, swipeDirection, returnWeekTransition?.toWeek ?? null),
    [currentWeek, maxWeek, returnWeekTransition, swipeDirection],
  )

  useEffect(() => {
    if (location.pathname === '/courses') {
      syncAndroidCourseWidgetSchedule(semesterStartDate)
    }
  }, [location.pathname, semesterStartDate])

  useEffect(() => {
    const popupMessage = location.state?.message
    if (typeof popupMessage !== 'string' || popupMessage.length === 0) {
      return
    }

    messageApi.success(popupMessage).then(() => {
      window.history.replaceState({ ...window.history.state, usr: null }, '', location.pathname)
    })
  }, [location.state?.message, messageApi, navigate, location.pathname])

  useEffect(() => {
    const shouldOpenReminder = (() => {
      try {
        return sessionStorage.getItem(IMPORT_START_DATE_REMINDER_KEY) === '1'
      } catch {
        return false
      }
    })()

    const popupMessage = (() => {
      try {
        return sessionStorage.getItem(SUCCESSFUL_IMPORT_MESSAGE_KEY)
      } catch {
        return null
      }
    })()

    if (!shouldOpenReminder || !popupMessage) {
      return
    }

    messageApi.success(popupMessage)
    // This effect consumes a one-shot import flag from sessionStorage.
    setIsStartDateReminderOpen(true)

    try {
      sessionStorage.removeItem(IMPORT_START_DATE_REMINDER_KEY)
      sessionStorage.removeItem(SUCCESSFUL_IMPORT_MESSAGE_KEY)
    } catch {
      // no-op: keep the flow resilient if storage is unavailable
    }
  }, [messageApi])

  useEffect(() => {
    const nextWeekViewContext = `${scheduleWeekViewId}:${semesterStartDate}:${maxWeek}`
    if (weekViewContextRef.current !== nextWeekViewContext) {
      weekViewContextRef.current = nextWeekViewContext
      setWeekView(
        resolveInitialScheduleWeekView(
          scheduleWeekViewId,
          semesterStartDate,
          inferredCurrentWeek,
          maxWeek,
        ),
      )
      return
    }

    if (weekView.week === inferredCurrentWeek) {
      if (weekView.hasManualOverride) {
        clearRememberedScheduleWeek(scheduleWeekViewId)
        setWeekView({
          week: inferredCurrentWeek,
          hasManualOverride: false,
        })
      }
      return
    }

    if (!weekView.hasManualOverride) {
      setWeekView({
        week: inferredCurrentWeek,
        hasManualOverride: false,
      })
    }
  }, [
    inferredCurrentWeek,
    maxWeek,
    scheduleWeekViewId,
    semesterStartDate,
    weekView.hasManualOverride,
    weekView.week,
  ])

  const activeTimeSlots = useMemo(() => {
    if (!scheduleData) {
      return []
    }

    return resolveScheduleTimeSlotsByPreset(scheduleData, scheduleTimeSlotPresetId)
  }, [scheduleData, scheduleTimeSlotPresetId])

  const lessonCount = useMemo(() => {
    if (!scheduleData) {
      return MAX_LESSON_COUNT
    }

    return getScheduleLessonCount(scheduleData.table.nodes, activeTimeSlots, scheduleData.lessons)
  }, [activeTimeSlots, scheduleData])

  const lessonIndexes = useMemo(
    () => Array.from({ length: lessonCount }, (_, index) => index + 1),
    [lessonCount],
  )

  const lessonTimes = useMemo(() => {
    const timeSlotMap = new Map<number, WakeupTimeSlot>()
    activeTimeSlots.forEach((slot) => {
      if (!timeSlotMap.has(slot.node)) {
        timeSlotMap.set(slot.node, slot)
      }
    })

    return lessonIndexes.map((lessonNumber) => {
      const slot = timeSlotMap.get(lessonNumber)
      return {
        startTime: formatTimeText(slot?.startTime ?? ''),
        endTime: formatTimeText(slot?.endTime ?? ''),
      }
    })
  }, [activeTimeSlots, lessonIndexes])

  const prevWeekdayDateLabels = useMemo(
    () => getWeekdayDateLabels(semesterStartDate, swipeState.prevWeek),
    [semesterStartDate, swipeState.prevWeek],
  )
  const currentWeekdayDateLabels = useMemo(
    () => getWeekdayDateLabels(semesterStartDate, swipeState.currentWeek),
    [semesterStartDate, swipeState.currentWeek],
  )
  const nextWeekdayDateLabels = useMemo(
    () => getWeekdayDateLabels(semesterStartDate, swipeState.nextWeek),
    [semesterStartDate, swipeState.nextWeek],
  )

  const prevMonthLabel = getWeekMonthLabel(semesterStartDate, swipeState.prevWeek, currentDate)
  const currentMonthLabel = getWeekMonthLabel(
    semesterStartDate,
    swipeState.currentWeek,
    currentDate,
  )
  const nextMonthLabel = getWeekMonthLabel(semesterStartDate, swipeState.nextWeek, currentDate)

  const weekRenderDataCache = useMemo(() => {
    const cache = new Map<number, WeekScheduleRenderData>()

    if (!scheduleData) {
      return cache
    }

    const weekStart = Math.max(1, currentWeek - PRELOAD_WEEK_RADIUS)
    const weekEnd = Math.min(maxWeek, currentWeek + PRELOAD_WEEK_RADIUS)

    for (let week = weekStart; week <= weekEnd; week += 1) {
      cache.set(week, buildWeekScheduleRenderData(scheduleData, week, lessonCount))
    }

    if (
      returnWeekTransition &&
      (returnWeekTransition.toWeek < weekStart || returnWeekTransition.toWeek > weekEnd)
    ) {
      cache.set(
        returnWeekTransition.toWeek,
        buildWeekScheduleRenderData(scheduleData, returnWeekTransition.toWeek, lessonCount),
      )
    }

    return cache
  }, [currentWeek, lessonCount, maxWeek, returnWeekTransition, scheduleData])

  const getWeekRenderData = (weekNumber: number) =>
    weekRenderDataCache.get(weekNumber) ?? EMPTY_WEEK_RENDER_DATA

  const applyViewedWeek = (nextWeek: number) => {
    const normalizedWeek = clampScheduleWeek(nextWeek, maxWeek)
    const hasManualOverride = normalizedWeek !== inferredCurrentWeek

    if (hasManualOverride) {
      rememberScheduleWeek(scheduleWeekViewId, semesterStartDate, normalizedWeek)
    } else {
      clearRememberedScheduleWeek(scheduleWeekViewId)
    }

    setWeekView({
      week: normalizedWeek,
      hasManualOverride,
    })
  }

  const finishSwipeTransition = (direction: 'prev' | 'next' | null, fromWeek: number) => {
    if (swipeTransitionTimeoutRef.current !== null) {
      window.clearTimeout(swipeTransitionTimeoutRef.current)
      swipeTransitionTimeoutRef.current = null
    }

    if (direction) {
      const nextWeek = direction === 'prev' ? Math.max(1, fromWeek - 1) : fromWeek + 1
      applyViewedWeek(nextWeek)
      setSwipeDirection(null)
      setIsAnimating(false)
      return
    }

    setIsResetting(false)
  }

  const scheduleSwipeTransitionFallback = (direction: 'prev' | 'next' | 'reset') => {
    if (swipeTransitionTimeoutRef.current !== null) {
      window.clearTimeout(swipeTransitionTimeoutRef.current)
    }

    const fromWeek = currentWeek
    swipeTransitionTimeoutRef.current = window.setTimeout(() => {
      finishSwipeTransition(direction === 'reset' ? null : direction, fromWeek)
    }, SWIPE_TRANSITION_FALLBACK_MS)
  }

  useEffect(
    () => () => {
      if (swipeTransitionTimeoutRef.current !== null) {
        window.clearTimeout(swipeTransitionTimeoutRef.current)
      }
      if (returnWeekAnimationTimeoutRef.current !== null) {
        window.clearTimeout(returnWeekAnimationTimeoutRef.current)
      }
    },
    [],
  )

  const handleTouchStart = (event: TouchEvent<HTMLElement>) => {
    if (isAnimating) {
      return
    }

    setSwipeDirection(null)
    setIsResetting(false)
    dragOffsetXRef.current = 0
    setIsDragging(false)
    gestureAxisRef.current = 'undecided'
    touchStartXRef.current = event.touches[0]?.clientX ?? null
    touchStartYRef.current = event.touches[0]?.clientY ?? null
  }

  const synchronizeSwipePaneScrollPositions = () => {
    const scrollAreas = trackRef.current?.querySelectorAll<HTMLDivElement>('.schedule-scroll-area')
    if (!scrollAreas) {
      return
    }

    const currentScrollTop = scrollAreas[1]?.scrollTop
    if (typeof currentScrollTop !== 'number') {
      return
    }

    scrollAreas.forEach((scrollArea) => {
      if (scrollArea.scrollTop !== currentScrollTop) {
        scrollArea.scrollTop = currentScrollTop
      }
    })
  }

  // 跟手位移直接写入 DOM，避免每个 touchmove 触发 setState 与整页 re-render；
  // trackStyle 仍由 React 托管，保证松手时 inline transform 的移除与释放动画 class 在同一次提交生效。
  const applyDragOffset = (offsetX: number) => {
    dragOffsetXRef.current = offsetX

    if (trackRef.current) {
      trackRef.current.style.transform = `translateX(calc(-33.3333% + ${offsetX}px))`
    }
  }

  const handleTouchMove = (event: TouchEvent<HTMLElement>) => {
    const touchStartX = touchStartXRef.current
    const touchStartY = touchStartYRef.current

    if (isAnimating || touchStartX === null || touchStartY === null) {
      return
    }

    const touch = event.touches[0]
    if (!touch) {
      return
    }

    const deltaX = touch.clientX - touchStartX
    const deltaY = touch.clientY - touchStartY

    if (gestureAxisRef.current === 'undecided') {
      if (Math.abs(deltaX) < 8 && Math.abs(deltaY) < 8) {
        return
      }

      if (Math.abs(deltaX) > Math.abs(deltaY)) {
        gestureAxisRef.current = 'horizontal'
        synchronizeSwipePaneScrollPositions()
      } else {
        gestureAxisRef.current = 'vertical'
        return
      }
    }

    if (gestureAxisRef.current === 'vertical') {
      return
    }

    if (!isDragging) {
      setIsDragging(true)
    }

    if (deltaX > 0 && currentWeek <= 1) {
      applyDragOffset(deltaX * 0.35)
      return
    }

    if (deltaX < 0 && currentWeek >= maxWeek) {
      applyDragOffset(deltaX * 0.35)
      return
    }

    applyDragOffset(deltaX)
  }

  const handleTouchEnd = (event: TouchEvent<HTMLElement>) => {
    const touchStartX = touchStartXRef.current

    if (isAnimating || touchStartX === null) {
      touchStartXRef.current = null
      touchStartYRef.current = null
      return
    }

    if (gestureAxisRef.current !== 'horizontal') {
      touchStartXRef.current = null
      touchStartYRef.current = null
      gestureAxisRef.current = 'undecided'
      dragOffsetXRef.current = 0
      setIsDragging(false)
      return
    }

    const touchEndX = event.changedTouches[0]?.clientX
    if (typeof touchEndX !== 'number') {
      touchStartXRef.current = null
      touchStartYRef.current = null
      gestureAxisRef.current = 'undecided'
      dragOffsetXRef.current = 0
      setIsDragging(false)
      return
    }

    const deltaX = touchEndX - touchStartX
    touchStartXRef.current = null
    touchStartYRef.current = null
    gestureAxisRef.current = 'undecided'
    dragOffsetXRef.current = 0
    setIsDragging(false)

    if (Math.abs(deltaX) < 56) {
      setIsResetting(true)
      scheduleSwipeTransitionFallback('reset')
      return
    }

    if (deltaX > 0) {
      if (currentWeek <= 1) {
        setIsResetting(true)
        scheduleSwipeTransitionFallback('reset')
        return
      }

      setIsResetting(false)
      setIsAnimating(true)
      setSwipeDirection('prev')
      scheduleSwipeTransitionFallback('prev')
      return
    }

    if (currentWeek >= maxWeek) {
      setIsResetting(true)
      scheduleSwipeTransitionFallback('reset')
      return
    }

    setIsResetting(false)
    setIsAnimating(true)
    synchronizeSwipePaneScrollPositions()
    setSwipeDirection('next')
    scheduleSwipeTransitionFallback('next')
  }

  const handleSwipeTransitionEnd = (event: TransitionEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || event.propertyName !== 'transform') {
      return
    }

    if (swipeDirection || isResetting) {
      finishSwipeTransition(swipeDirection, currentWeek)
    }
  }

  const trackClassName = useMemo(() => {
    if (swipeDirection) {
      return `schedule-swipe-track is-${swipeDirection}`
    }

    if (isResetting) {
      return 'schedule-swipe-track is-reset'
    }

    if (isDragging) {
      return 'schedule-swipe-track is-dragging'
    }

    if (returnWeekTransition) {
      return `schedule-swipe-track is-returning-${returnWeekTransition.direction}`
    }

    return 'schedule-swipe-track'
  }, [isDragging, isResetting, returnWeekTransition, swipeDirection])

  const trackStyle = isDragging
    ? { transform: `translateX(calc(-33.3333% + ${dragOffsetXRef.current}px))` }
    : undefined

  const handleGoPrevWeek = () => {
    if (isAnimating || isDragging || currentWeek <= 1) {
      return
    }

    setIsResetting(false)
    setIsAnimating(true)
    synchronizeSwipePaneScrollPositions()
    setSwipeDirection('prev')
    scheduleSwipeTransitionFallback('prev')
  }

  const handleGoNextWeek = () => {
    if (isAnimating || isDragging || currentWeek >= maxWeek) {
      return
    }

    setIsResetting(false)
    setIsAnimating(true)
    synchronizeSwipePaneScrollPositions()
    setSwipeDirection('next')
    scheduleSwipeTransitionFallback('next')
  }

  const handleReturnToCurrentWeek = () => {
    if (isAnimating || isDragging || currentWeek === inferredCurrentWeek) {
      return
    }

    if (returnWeekAnimationTimeoutRef.current !== null) {
      window.clearTimeout(returnWeekAnimationTimeoutRef.current)
    }

    setSwipeDirection(null)
    setIsResetting(false)
    dragOffsetXRef.current = 0
    const returnTargetWeek = inferredCurrentWeek
    setReturnWeekTransition({
      direction: returnTargetWeek > currentWeek ? 'next' : 'prev',
      toWeek: returnTargetWeek,
    })
    setIsAnimating(true)
    returnWeekAnimationTimeoutRef.current = window.setTimeout(() => {
      returnWeekAnimationTimeoutRef.current = null
      applyViewedWeek(returnTargetWeek)
      setReturnWeekTransition(null)
      setIsAnimating(false)
    }, RETURN_WEEK_ANIMATION_MS)
  }

  const handleOpenWeekPicker = () => {
    if (isAnimating || isDragging) {
      return
    }

    setSelectedWeekForPicker(currentWeek)
    setIsWeekPickerOpen(true)
  }

  const handleConfirmWeekSelection = () => {
    setIsWeekPickerOpen(false)
    if (selectedWeekForPicker === currentWeek || isAnimating || isDragging) {
      return
    }

    setSwipeDirection(null)
    setIsResetting(false)
    dragOffsetXRef.current = 0
    applyViewedWeek(selectedWeekForPicker)
  }

  const handleOpenCourseDetail = (courses: WeekCellCourse[], day: number, node: number) => {
    if (courses.length === 0) {
      return
    }

    setSelectedCourses(courses)
    setSelectedDay(day)
    setSelectedNode(node)
    setExpandedCourseDetailMap({})
    setIsCourseDetailOpen(true)
  }

  const handleCloseCourseDetail = () => {
    setIsCourseDetailOpen(false)
    setSelectedCourses([])
    setExpandedCourseDetailMap({})
  }

  const handleToggleCourseDetail = (instanceId: string) => {
    setExpandedCourseDetailMap((previousMap) => ({
      ...previousMap,
      [instanceId]: !previousMap[instanceId],
    }))
  }

  const selectedWeekday = WEEKDAY_LABELS[selectedDay - 1] ?? ''
  const [isExitConfirmOpen, setIsExitConfirmOpen] = useState(false)
  const [isSaveNameModalOpen, setIsSaveNameModalOpen] = useState(false)
  const [saveNameInput, setSaveNameInput] = useState('')
  const [isSavingIntersection, setIsSavingIntersection] = useState(false)
  const saveIntersectionOperationRef = useRef(new SinglePendingOperation())

  const finalizePreviewExit = () => {
    clearIntersectionPreviewPayload()
    navigate(resolveBackPath(INTERSECTION_PREVIEW_PATH), { replace: true })
  }

  const handleDiscardPreview = () => {
    setIsExitConfirmOpen(false)
    finalizePreviewExit()
  }

  const handleRequestExitPreview = () => {
    if (!isIntersectionPreviewMode) {
      navigate('/mine/schedule-settings')
      return
    }

    setIsExitConfirmOpen(true)
  }

  useEffect(() => {
    if (!isIntersectionPreviewMode) {
      return
    }

    const handleAnimatedBack = (event: Event) => {
      const customEvent = event as CustomEvent<AnimatedBackRequestDetail>
      if (customEvent.detail.handled) {
        return
      }

      setIsExitConfirmOpen(true)
      customEvent.detail.handled = true
    }

    window.addEventListener(ANIMATED_BACK_EVENT, handleAnimatedBack)
    return () => {
      window.removeEventListener(ANIMATED_BACK_EVENT, handleAnimatedBack)
    }
  }, [isIntersectionPreviewMode])

  const handleConfirmSavePreview = () => {
    if (!intersectionPreviewPayload) {
      setIsExitConfirmOpen(false)
      finalizePreviewExit()
      return
    }

    setSaveNameInput(intersectionPreviewPayload.defaultSaveName)
    setIsExitConfirmOpen(false)
    setIsSaveNameModalOpen(true)
  }

  const handleGoToScheduleSettings = () => {
    setIsStartDateReminderOpen(false)
    navigate('/mine/schedule-settings')
  }

  const handleAddScheduleMenuClick = (key: string) => {
    switch (key) {
      case 'addCourses':
        navigate(APP_ROUTE_PATHS.coursesAddCoursesPage)
        return
      case 'viewAllCourses':
        navigate(APP_ROUTE_PATHS.coursesAllCoursesPage)
        return
      case 'selectSchedule':
        navigate(APP_ROUTE_PATHS.mineScheduleSettings)
        return
    }
  }

  const handleCloseStartDateReminder = () => {
    setIsStartDateReminderOpen(false)
  }

  const handleSubmitSaveName = async () => {
    if (!intersectionPreviewPayload) {
      setIsSaveNameModalOpen(false)
      finalizePreviewExit()
      return
    }

    await saveIntersectionOperationRef.current.run(async () => {
      const preferredName =
        saveNameInput.trim() || intersectionPreviewPayload.defaultSaveName || '课表取交集'
      try {
        const saveResult = await saveScheduleDataWithOptions(
          intersectionPreviewPayload.scheduleData,
          {
            themeId: activeScheduleEntry?.themeId ?? 'skyBlue',
            semesterStartDate:
              activeScheduleEntry?.semesterStartDate || getActiveScheduleSemesterStartDate(),
            timeSlotPresetId: 'union',
            preferredName,
            setActive: true,
          },
        )

        if (!saveResult.ok) {
          messageApi.error('课表保存失败，请稍后重试')
          return
        }

        setIsSaveNameModalOpen(false)
        finalizePreviewExit()
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : '课表保存失败'
        messageApi.error(errorMessage)
      }
    }, setIsSavingIntersection)
  }

  useBackDismiss(isCourseDetailOpen, handleCloseCourseDetail)
  useBackDismiss(isStartDateReminderOpen, handleCloseStartDateReminder)
  useBackDismiss(isExitConfirmOpen, handleDiscardPreview)
  useBackDismiss(isSaveNameModalOpen, () => setIsSaveNameModalOpen(false))
  useBackDismiss(isWeekPickerOpen, () => setIsWeekPickerOpen(false))

  if (shouldShowCoursesFirstUseGuide(savedScheduleCount, isIntersectionPreviewMode)) {
    return (
      <div className="courses-page courses-page--first-use">
        {contextHolder}
        <CoursesFirstUseGuide onImport={() => navigate('/mine/schedule-settings')} />
      </div>
    )
  }

  return (
    <div className="courses-page">
      {contextHolder}
      <header className="courses-header">
        <div className="courses-date-panel">
          <button
            type="button"
            className={`courses-week ${isWeekPickerOpen ? 'is-open' : ''}`}
            aria-haspopup="dialog"
            aria-label={`选择周次，当前第 ${currentWeek} 周`}
            onClick={handleOpenWeekPicker}
          >
            <span>第 {currentWeek} 周</span>
            <CaretDownFilled aria-hidden="true" />
          </button>
          {semesterStatusText ? (
            <span className="courses-week-status">{semesterStatusText}</span>
          ) : null}
        </div>

        <div className="courses-actions">
          <TransparentIconButton
            ariaLabel="上一周"
            icon={<LeftOutlined />}
            onClick={handleGoPrevWeek}
          />
          <TransparentIconButton
            ariaLabel="下一周"
            icon={<RightOutlined />}
            onClick={handleGoNextWeek}
          />
          <Dropdown
            trigger={['click']}
            placement="bottomRight"
            menu={{
              items: [
                { key: 'addCourses', label: '添加课程' },
                { key: 'viewAllCourses', label: '查看所有课程' },
                { key: 'selectSchedule', label: '选择课程表' },
              ],
              onClick: ({ key }) => handleAddScheduleMenuClick(key),
            }}
          >
            <TransparentIconButton ariaLabel="添加课表" icon={<PlusOutlined />} />
          </Dropdown>
          <TransparentIconButton
            ariaLabel={isIntersectionPreviewMode ? '关闭临时课表' : '更多操作'}
            icon={isIntersectionPreviewMode ? <CloseOutlined /> : <SettingOutlined />}
            onClick={handleRequestExitPreview}
          />
        </div>
      </header>

      <section
        className="schedule-swipe-viewport"
        aria-label="课程表"
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
      >
        <div
          ref={trackRef}
          className={trackClassName}
          style={trackStyle}
          onTransitionEnd={handleSwipeTransitionEnd}
        >
          <div className="schedule-swipe-page">
            <ScheduleScrollPane>
              {renderScheduleTable(
                scheduleThemePreset,
                autoSimplifyHintEnabled,
                getWeekRenderData(swipeState.prevWeek),
                lessonIndexes,
                lessonTimes,
                scheduleWeekdayLabels,
                scheduleWeekdayOffset,
                prevWeekdayDateLabels,
                getCurrentWeekdayIndex(semesterStartDate, swipeState.prevWeek, currentDate),
                prevMonthLabel,
                handleOpenCourseDetail,
              )}
            </ScheduleScrollPane>
          </div>
          <div className="schedule-swipe-page">
            <ScheduleScrollPane>
              {renderScheduleTable(
                scheduleThemePreset,
                autoSimplifyHintEnabled,
                getWeekRenderData(swipeState.currentWeek),
                lessonIndexes,
                lessonTimes,
                scheduleWeekdayLabels,
                scheduleWeekdayOffset,
                currentWeekdayDateLabels,
                getCurrentWeekdayIndex(semesterStartDate, swipeState.currentWeek, currentDate),
                currentMonthLabel,
                handleOpenCourseDetail,
              )}
            </ScheduleScrollPane>
          </div>
          <div className="schedule-swipe-page">
            <ScheduleScrollPane>
              {renderScheduleTable(
                scheduleThemePreset,
                autoSimplifyHintEnabled,
                getWeekRenderData(swipeState.nextWeek),
                lessonIndexes,
                lessonTimes,
                scheduleWeekdayLabels,
                scheduleWeekdayOffset,
                nextWeekdayDateLabels,
                getCurrentWeekdayIndex(semesterStartDate, swipeState.nextWeek, currentDate),
                nextMonthLabel,
                handleOpenCourseDetail,
              )}
            </ScheduleScrollPane>
          </div>
        </div>
      </section>

      {currentWeek !== inferredCurrentWeek && !isSemesterNotStarted && (
        <ReturnToCurrentWeekButton
          inferredCurrentWeek={inferredCurrentWeek}
          onReturn={handleReturnToCurrentWeek}
        />
      )}

      <QmuiModal
        title="选择周次"
        open={isWeekPickerOpen}
        onOk={handleConfirmWeekSelection}
        onCancel={() => setIsWeekPickerOpen(false)}
        okText="确定"
        cancelText="取消"
      >
        <QmuiWheelPicker
          ariaLabel="选择周次"
          value={selectedWeekForPicker}
          onChange={setSelectedWeekForPicker}
          options={weekOptions}
          showBackground={false}
        />
      </QmuiModal>

      <Modal
        title={`课程详情 · 星期${selectedWeekday} 第${selectedNode}节`}
        open={isCourseDetailOpen}
        onCancel={handleCloseCourseDetail}
        footer={null}
      >
        <div className="course-detail-list">
          {selectedCourses.map((course) => {
            const isExpanded = Boolean(expandedCourseDetailMap[course.lesson.instanceId])

            return (
              <article key={course.lesson.instanceId} className="course-detail-item">
                <div className="course-detail-title-row">
                  <h3 className="course-detail-name">{course.name}</h3>
                  {activeScheduleEntry && !isIntersectionPreviewMode && (
                    <TransparentIconButton
                      ariaLabel={`修改 ${course.name}`}
                      onClick={() =>
                        navigate(
                          APP_ROUTE_PATHS.coursesEditCoursePage
                            .replace(':scheduleId', encodeURIComponent(activeScheduleEntry.id))
                            .replace(':courseId', String(course.courseId))
                            .replace(':instanceId', encodeURIComponent(course.lesson.instanceId)),
                        )
                      }
                      icon={<EditOutlined />}
                    />
                  )}
                </div>

                <p className="course-detail-line">学分：{formatCourseCredit(course.credit)}</p>
                <p className="course-detail-line">教室：{course.room || '-'}</p>
                <p className="course-detail-line">教师：{course.teacher || '-'}</p>
                <p className="course-detail-line">
                  周次：第{course.lesson.startWeek}-{course.lesson.endWeek}周
                </p>
                <p className="course-detail-line">
                  节次：
                  {course.lesson.startNode === course.lesson.endNode
                    ? `第${course.lesson.startNode}节`
                    : `第${course.lesson.startNode}-${course.lesson.endNode}节`}
                </p>

                <button
                  type="button"
                  className="course-detail-toggle"
                  onClick={() => handleToggleCourseDetail(course.lesson.instanceId)}
                >
                  {isExpanded ? '点击收起详情' : '点击展开详情'}
                </button>

                {isExpanded && (
                  <div className="course-detail-extra">
                    <p className="course-detail-line">
                      课程详情：{course.lesson.detailText || '暂无课程详情'}
                    </p>
                  </div>
                )}
              </article>
            )
          })}
        </div>
      </Modal>

      <Modal
        title="设置学期起始时间"
        open={isStartDateReminderOpen}
        onOk={handleGoToScheduleSettings}
        onCancel={handleCloseStartDateReminder}
        okText="去设置"
        cancelText="暂不设置"
      >
        <p className="schedule-switch-empty">
          导入成功。第一教学周从周一（{semesterStartDate}）开始，请核对日期。
        </p>
      </Modal>

      <Modal
        title="保存交集课表"
        open={isExitConfirmOpen}
        onOk={handleConfirmSavePreview}
        onCancel={handleDiscardPreview}
        okText="保存"
        cancelText="不保存"
      >
        <p className="schedule-switch-empty">退出临时课表前，是否保存本次取交集结果？</p>
      </Modal>

      <Modal
        title="设置保存名称"
        open={isSaveNameModalOpen}
        onOk={handleSubmitSaveName}
        onCancel={() => setIsSaveNameModalOpen(false)}
        confirmLoading={isSavingIntersection}
        okButtonProps={{ disabled: isSavingIntersection }}
        cancelButtonProps={{ disabled: isSavingIntersection }}
        okText="确定保存"
        cancelText="取消"
      >
        <Input
          value={saveNameInput}
          placeholder={intersectionPreviewPayload?.defaultSaveName ?? 'A/B/Z'}
          onChange={(event) => setSaveNameInput(event.target.value)}
        />
      </Modal>
    </div>
  )
}

export default CoursesPage
