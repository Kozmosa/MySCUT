// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  extractScutSchedulePdf,
  parseScutSchedulePdfContract,
  type ExtractedSchedulePdf,
} from '../../../src/core/schedule/importScutPdf'
import { mapScutSchedulePdf } from '../../../src/core/schedule/mapScutSchedulePdf'

let original: ExtractedSchedulePdf
beforeAll(async () => {
  const runtime = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const bytes = readFileSync('tests/fixtures/public/scutSchedule.print.synthetic.pdf')
  original = await extractScutSchedulePdf(new File([bytes], 'TEST-print.pdf'), {
    runtime,
    pdfAssetBaseUrl: resolve('node_modules/pdfjs-dist') + sep,
  })
})

describe('SCUT print export', () => {
  it('joins a split class, preserves multiple arrangements under one title and maps Sunday', () => {
    const contract = parseScutSchedulePdfContract(original)
    const schedule = mapScutSchedulePdf(contract, original.meta, {
      semesterStartDate: '2026-08-31',
    })
    expect(schedule.courses.map((c) => c.name)).toEqual([
      'TEST-COURSE-A',
      'TEST-COURSE-B',
      'TEST-COURSE-C',
    ])
    expect(
      schedule.lessons.map((l) => [
        l.courseId,
        l.day,
        l.startNode,
        l.endNode,
        l.startWeek,
        l.endWeek,
        l.weekStep,
      ]),
    ).toEqual([
      [1, 1, 1, 2, 1, 4, 1],
      [1, 1, 1, 2, 7, 7, 1],
      [2, 2, 6, 7, 2, 12, 2],
      [3, 7, 9, 10, 1, 9, 2],
      [3, 7, 11, 12, 11, 11, 1],
    ])
    expect(schedule.lessons[2]).toMatchObject({ teacher: 'TEST-TEACHER-A', room: 'TEST-ROOM-A' })
    expect(schedule.raw).toMatchObject({
      layout: 'scut-print-timetable-v2',
      parserVersion: 2,
      pageCount: 2,
    })
    expect(JSON.stringify(schedule)).not.toContain('TEST-STUDENT')
    expect(schedule.table.showSun).toBe(true)
    expect(() =>
      mapScutSchedulePdf(
        contract,
        { ...original.meta, pageCount: 1 },
        { semesterStartDate: '2026-08-31' },
      ),
    ).toThrow('诊断信息')
  })

  it('continues over more than two pages without relying on a fixed break', () => {
    const data = structuredClone(original)
    const last = data.pages[1]
    const middle = { ...last, items: last.items.filter((i) => i.x < 200) }
    last.items = last.items.filter((i) => i.x >= 200)
    last.pageNumber = 3
    data.pages.splice(1, 0, middle)
    data.meta.pageCount = 3
    expect(parseScutSchedulePdfContract(data).lessons).toEqual(
      parseScutSchedulePdfContract(original).lessons,
    )
  })

  it('rejects incomplete, duplicated, out-of-order or mixed sheets instead of returning partial courses', () => {
    const [first, last] = original.pages
    const truncated = { ...original, meta: { ...original.meta, pageCount: 1 }, pages: [first] }
    expect(() => parseScutSchedulePdfContract(truncated)).toThrow('缺页')
    expect(() => parseScutSchedulePdfContract({ ...original, pages: [last, first] })).toThrow(
      '顺序',
    )
    expect(() =>
      parseScutSchedulePdfContract({ ...original, pages: [first, { ...first, pageNumber: 2 }] }),
    ).toThrow()
    expect(() =>
      parseScutSchedulePdfContract({ ...original, pages: [first, { ...last, items: [] }] }),
    ).toThrow('空白')
    const edit = (from: string, to: string) => {
      const data = structuredClone(original)
      const line = data.pages[1].items.find((i) => i.text.includes(from))!
      line.text = line.text.replace(from, to)
      return () => parseScutSchedulePdfContract(data)
    }
    expect(edit('2026-2027-1', '2026-2027-2')).toThrow('学期')
    expect(edit('/学分:2.0', '')).toThrow('字段')
    expect(edit('(11-12节)11周', '(9-10节)1-9周(单)')).toThrow('重复')
    expect(edit('11周', '7周(双)')).toThrow('双周')
  })
})
