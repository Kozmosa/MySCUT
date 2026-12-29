import type {
  ExtractedPdfPage,
  ScutPdfLessonContract,
  ScutSchedulePdfContract,
} from './importScutPdf'
import { createFormatError, parseWeekRanges } from './scutPdfFields'

type Line = { left: number; top: number; text: string; size: number }
type Term = { academicYear: string; semester: number }

// The print export uses a portrait media box with /Rotate 90. In PDF coordinates
// the baselines run along +Y; displayed page coordinates are (y, x).
function readLines(page: ExtractedPdfPage) {
  if (page.rotation !== 90 || Math.abs(page.width - 842) > 2 || Math.abs(page.height - 595) > 2) {
    throw createFormatError('打印课表页面尺寸或方向不一致，请重新导出完整的横向 A4 课表')
  }
  const lines = page.items
    .filter((item) => item.text.trim())
    .map((item) => ({
      left: item.y,
      top: item.x,
      size: item.height,
      text: item.text.trim().replace(/：/g, ':'),
    }))
    .sort((a, b) => a.top - b.top || a.left - b.left)
  if (!lines.length) throw createFormatError('课表包含空白页或无法读取的文字，请勿使用扫描件')
  return lines
}

function readHeader(lines: Line[]): Term {
  const header = lines.filter((line) => line.top < 60)
  const term = header.find((line) => line.left < 60)?.text.match(/^(\d{4}-\d{4})学年第([123])学期$/)
  if (
    !term ||
    !header.some((line) => line.left > 200 && line.left < 500 && line.text.endsWith('课表')) ||
    !header.some((line) => line.left > 600 && /^学号:\s*\S+$/.test(line.text))
  ) {
    throw createFormatError('打印课表缺少完整的学年、学期、标题或学号')
  }
  const labels = lines.filter((line) => line.top >= 60 && line.top <= 76)
  if (
    !labels.some((line) => line.left < 63 && line.text === '时间段') ||
    !labels.some((line) => line.left >= 63 && line.left < 99 && line.text === '节次')
  ) {
    throw createFormatError('打印课表缺少时间段或节次列')
  }
  for (const [index, day] of Array.from('一二三四五六日').entries()) {
    if (
      !labels.some(
        (line) => line.text === '星期' + day && Math.abs(line.left - (133 + 104 * index)) < 4,
      )
    ) {
      throw createFormatError('打印课表的星期列不完整或位置不符')
    }
  }
  return { academicYear: term[1], semester: Number(term[2]) }
}

function readColumns(pages: ExtractedPdfPage[]) {
  const columns: Line[][] = Array.from({ length: 7 }, () => [])
  const nodes: string[] = []
  let term: Term | undefined
  for (const page of pages) {
    const lines = readLines(page)
    if (page.pageNumber === 1) term = readHeader(lines)
    const last = page.pageNumber === pages.length
    const footer = lines.find(
      (line) => line.left > 650 && /^打印时间:\s*\d{4}-\d{2}-\d{2}$/.test(line.text),
    )
    if (last !== Boolean(footer))
      throw createFormatError('课表缺页或拼接了多份文件，请选择单份完整课表')
    const bodyTop = page.pageNumber === 1 ? 76 : 16
    let bodyLines = 0
    for (const line of lines) {
      if (line.top <= bodyTop) {
        if (page.pageNumber !== 1) throw createFormatError('续页出现未知页眉')
        continue
      }
      if (
        footer &&
        Math.abs(line.top - footer.top) <= 1 &&
        (line === footer || (line.left < 25 && line.text.startsWith(':')))
      )
        continue
      if (line.top > (footer?.top ?? 580) || line.text.startsWith('学号:')) {
        throw createFormatError('续页包含额外内容，请勿合并不同课表')
      }
      if (line.left < 63 && ['上午', '下午', '晚上'].includes(line.text)) continue
      if (line.left >= 63 && line.left < 99 && /^\d{1,2}$/.test(line.text)) {
        nodes.push(line.text)
        continue
      }
      const column = Math.round((line.left - 104) / 104)
      if (
        !columns[column] ||
        Math.abs(line.left - (104 + 104 * column)) > 3 ||
        (line.size !== 8 && line.size !== 9)
      ) {
        throw createFormatError('打印课表续页或课程列位置不符，请使用未编辑的教务导出文件')
      }
      columns[column].push(line)
      bodyLines++
    }
    if (!bodyLines) throw createFormatError('打印课表中存在没有课程内容的页面')
  }
  if (!term || nodes.join(',') !== '1,2,3,4,5,6,7,8,9,10,11,12') {
    throw createFormatError('打印课表节次不完整或页面顺序有误')
  }
  return { columns, term }
}

function parseArrangement(
  text: string,
  term: Term,
  courseName: string,
  day: ScutPdfLessonContract['day'],
) {
  const [
    slot,
    campus,
    room,
    teacher,
    section,
    group,
    exam,
    note,
    hours,
    weekly,
    total,
    credits,
    extra,
  ] = text.split('/')
  const match = slot.match(/^\((\d{1,2})-(\d{1,2})节\)(.+周(?:\([单双]\))?)$/)
  const startNode = Number(match?.[1])
  const endNode = Number(match?.[2])
  const credit = Number(credits?.slice(3))
  if (
    !match ||
    startNode < 1 ||
    endNode < startNode ||
    endNode > 12 ||
    !/^校区:.+/.test(campus) ||
    !/^场地:.+/.test(room) ||
    !/^教师:.+/.test(teacher) ||
    !section?.startsWith('教学班:(' + term.academicYear + '-' + term.semester + ')-') ||
    !group?.startsWith('教学班组成:') ||
    !exam?.startsWith('考核方式:') ||
    !note?.startsWith('选课备注:') ||
    !hours?.startsWith('课程学时组成:') ||
    !weekly?.startsWith('周学时:') ||
    !total?.startsWith('总学时:') ||
    !/^学分:\d+(?:\.\d+)?$/.test(credits) ||
    credit <= 0 ||
    extra !== undefined
  ) {
    throw createFormatError('课程字段不完整、节次无效或学期不一致，请重新导出原始课表')
  }
  const weekExpression = match[3]
  if (
    !/^\d{1,2}(?:-\d{1,2})?周(?:\([单双]\))?(?:,\d{1,2}(?:-\d{1,2})?周(?:\([单双]\))?)*$/.test(
      weekExpression,
    )
  ) {
    throw createFormatError('打印课表中有未识别的周次')
  }
  const lesson: ScutPdfLessonContract = {
    day,
    courseName,
    startNode,
    endNode,
    weekExpression,
    weekRanges: parseWeekRanges(weekExpression),
    room: room.slice(3).trim(),
    teacher: teacher.slice(3).trim(),
    credit,
  }
  return { lesson, campus: campus.slice(3).trim() }
}

export function parseScutPrintSchedule(pages: ExtractedPdfPage[]): ScutSchedulePdfContract {
  const { columns, term } = readColumns(pages)
  const lessons: ScutPdfLessonContract[] = []
  const campuses = new Set<string>()
  const seen = new Set<string>()
  columns.forEach((column, index) => {
    const day = (index + 1) as ScutPdfLessonContract['day']
    // One 9pt title can own several 8pt arrangements. Join wrapped text in the
    // same weekday across page breaks, never across adjacent columns.
    for (let i = 0; i < column.length;) {
      let courseName = ''
      let detail = ''
      while (column[i]?.size === 9) courseName += column[i++].text
      while (column[i]?.size === 8) detail += column[i++].text
      if (!courseName || !detail) throw createFormatError('课名或上课安排缺失，请检查课表分页')
      for (const text of detail.split(/(?=\(\d{1,2}-\d{1,2}节\))/)) {
        const { lesson, campus } = parseArrangement(text, term, courseName, day)
        const key = JSON.stringify(lesson)
        if (seen.has(key)) throw createFormatError('检测到重复上课安排，请检查是否有重复页面')
        seen.add(key)
        campuses.add(campus)
        lessons.push(lesson)
      }
    }
  })
  return {
    version: 2,
    layout: 'scut-print-timetable-v2',
    pageCount: pages.length,
    title: '华工教务课表',
    ...term,
    campus: [...campuses].join('、'),
    lessons,
  }
}
