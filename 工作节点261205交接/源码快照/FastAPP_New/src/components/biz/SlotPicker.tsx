import { View } from '@tarojs/components'
import type { SlotOption } from '@/shared/types'

export interface SlotPickerProps {
  slots: SlotOption[]
  selected?: SlotOption
  loading?: boolean
  emptyText?: string
  onSelect: (slot: SlotOption) => void
}

/**
 * 时段选择：时段由"套系时长 + 营业时间 + 已占用区间"推导，不再有固定名额概念。
 * 不可选的原因是"这段已经被占"，所以只显示"已约"，不显示"剩余 N 位"。
 */
export function SlotPicker({ slots, selected, loading, emptyText, onSelect }: SlotPickerProps) {
  if (loading) {
    return <View className="py-4 text-center text-[12px] text-muted-foreground">正在排时段…</View>
  }
  if (slots.length === 0) {
    return (
      <View className="py-4 text-center text-[12px] text-muted-foreground">
        {emptyText ?? '当天排不下这个套系，换一天或换套系看看'}
      </View>
    )
  }

  return (
    <View className="flex flex-wrap gap-2">
      {slots.map((slot) => {
        const active = selected?.start === slot.start && selected?.end === slot.end
        const disabled = !slot.available
        return (
          <View
            key={`${slot.start}-${slot.end}`}
            className={[
              'flex w-[calc(50%-4px)] flex-col rounded-xl px-3 py-2',
              active ? 'bg-primary' : disabled ? 'bg-muted' : 'neu-inset',
            ].join(' ')}
            onClick={() => !disabled && onSelect(slot)}
          >
            <View
              className={`text-[15px] ${
                active ? 'text-white' : disabled ? 'text-muted-foreground' : 'text-foreground'
              }`}
            >
              {slot.start} - {slot.end}
            </View>
            <View className={`mt-0.5 text-[11px] ${active ? 'text-white/80' : 'text-muted-foreground'}`}>
              {disabled ? '已被约' : '可预约'}
            </View>
          </View>
        )
      })}
    </View>
  )
}
