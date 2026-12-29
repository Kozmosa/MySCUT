export function createFormatError(detail: string) {
  return new Error(`不支持的华工课表 PDF 格式：${detail}`)
}

export function parseWeekRanges(expression: string) {
  const normalized = expression
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/，/g, ',')
    .replace(/周/g, '')
    .replace(/\s+/g, '')
    .toUpperCase()
  const ranges = normalized.split(',').map((part) => {
    const match = part.match(/^(\d+)(?:-(\d+))?(?:\((ODD|EVEN|单|双)\)|\/(\d+))?$/)
    if (!match) {
      throw createFormatError(`无法识别周次“${expression}”`)
    }

    const startWeek = Number.parseInt(match[1], 10)
    const endWeek = Number.parseInt(match[2] ?? match[1], 10)
    const parity = match[3]
    const explicitStep = match[4] ? Number.parseInt(match[4], 10) : null
    const weekStep = explicitStep ?? (parity ? 2 : 1)

    if (startWeek < 1 || endWeek < startWeek || weekStep < 1) {
      throw createFormatError(`周次“${expression}”的范围或步长无效`)
    }

    if ((parity === 'ODD' || parity === '单') && startWeek % 2 !== 1) {
      throw createFormatError(`单周范围“${expression}”必须从单数周开始`)
    }

    if ((parity === 'EVEN' || parity === '双') && startWeek % 2 !== 0) {
      throw createFormatError(`双周范围“${expression}”必须从双数周开始`)
    }

    return {
      startWeek,
      endWeek,
      weekStep,
    }
  })

  if (ranges.length === 0) {
    throw createFormatError('课程缺少周次信息')
  }

  return ranges
}
