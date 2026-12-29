export function isScutPdfRaw(raw: unknown) {
  if (typeof raw !== 'object' || !raw) return false
  const value = raw as Record<string, unknown>
  return (
    value.kind === 'scutPdf' &&
    (typeof value.sourceFileName === 'string' || value.sourceFileName === null) &&
    (typeof value.byteLength === 'number' || value.byteLength === null) &&
    (typeof value.pageCount === 'number' || value.pageCount === null) &&
    (typeof value.pdfjsVersion === 'string' || value.pdfjsVersion === null) &&
    (typeof value.extractedAt === 'string' || value.extractedAt === null) &&
    ((value.layout === 'scut-student-timetable-v1' && value.parserVersion === 1) ||
      (value.layout === 'scut-print-timetable-v2' && value.parserVersion === 2))
  )
}
