import { DatePicker } from 'antd'
import zhCN from 'antd/es/date-picker/locale/zh_CN'
import dayjs from 'dayjs'
import 'dayjs/locale/zh-cn'
import { isSemesterMonday } from '../../../core/schedule/semesterStartDateUtils'

type Props = {
  id?: string
  date: string
  onChange: (date: string) => void
  disabled?: boolean
}

export function SemesterStartPicker({ id, date, onChange, disabled }: Props) {
  return (
    <>
      <DatePicker
        id={id}
        aria-label="学期开始日期"
        className="schedule-semester-date-picker"
        classNames={{ popup: { root: 'semester-monday-calendar' } }}
        locale={zhCN}
        inputReadOnly
        allowClear={false}
        showNow={false}
        disabled={disabled}
        disabledDate={(day, info) => info.type === 'date' && day.day() !== 1}
        format="YYYY-MM-DD"
        value={isSemesterMonday(date) ? dayjs(date) : null}
        placeholder="请选择周一"
        onChange={(day) => {
          if (day?.day() === 1) onChange(day.format('YYYY-MM-DD'))
        }}
      />
      <div className="semester-start-hint">只能选择第一教学周的周一。</div>
    </>
  )
}
