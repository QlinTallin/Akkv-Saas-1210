import { useMemo, useState } from 'react'
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native'
import { useRouter } from 'expo-router'
import { api } from '@/api'
import type { Photographer, ScheduleDay, ScheduleWindow, ServiceType } from '@/api/types'
import { useAuth } from '@/auth/AuthProvider'
import { OrderCard, nameTails } from '@/components/biz/OrderCard'
import { Button } from '@/components/ui/Button'
import { Card, Inset } from '@/components/ui/Card'
import { Icon } from '@/components/ui/Icon'
import { PageHeader, SectionTitle, Hint } from '@/components/ui/Section'
import { Segmented } from '@/components/ui/Segmented'
import { Sheet } from '@/components/ui/Sheet'
import { Empty, ErrorView, Loading } from '@/components/ui/States'
import { Screen } from '@/components/ui/Screen'
import { useMutation, useQuery } from '@/hooks/useQuery'
import {
  TIME_SLOTS,
  PRESET_ZHENGPIAN,
  PRESET_CHANGZHAO,
  findConflict,
  minutesOf,
  normalizeWindows,
} from '@/lib/time-slots'
import { calendarCells, dateLabel, monthTitle, addMonths, todayStr, weekdayHeaders } from '@/lib/format'
import { c, r, s } from '@/theme/tokens'
import { useAccent } from '@/theme/ThemeProvider'

const PHOTOGRAPHER_LABELS: Record<Photographer, string> = { qinglin: '青麟', xiaqi: '夏七' }
const WEEK = weekdayHeaders()

/** 42 格月历（与原版一致：固定 6 行高度，不跳动） */
function monthCells(month: string) {
  const base = calendarCells(month)
  const cells = base.map((x) => x.date)
  while (cells.length < 42) cells.push('')
  return cells
}

export default function ScheduleScreen() {
  const { user } = useAuth()
  const a = useAccent()
  const router = useRouter()
  const isAdmin = user?.role === 'admin'
  const [photographer, setPhotographer] = useState<Photographer>(user?.photographer ?? 'qinglin')
  const [month, setMonth] = useState(todayStr().slice(0, 7))
  const [selected, setSelected] = useState(todayStr())
  const [tab, setTab] = useState<'schedule' | 'orders'>('schedule')
  const [orderScope, setOrderScope] = useState<'all' | 'date'>('all')
  const [draft, setDraft] = useState<ScheduleWindow[] | null>(null)
  const [draftPreset, setDraftPreset] = useState<ServiceType | null>(null)
  const [addOpen, setAddOpen] = useState(false)
  const [addStart, setAddStart] = useState('10:00')
  const [addEnd, setAddEnd] = useState('12:00')
  const [addError, setAddError] = useState<string | null>(null)

  const monthQ = useQuery(`schedule:${photographer}:${month}`, () => api.adminSchedules(month, photographer))
  const windowsQ = useQuery(`windows:${photographer}:${selected}`, () => api.adminWindows(selected, photographer))
  const ordersAllQ = useQuery('orders:all', () => api.adminOrders({ limit: 100 }))
  const ordersDateQ = useQuery(`orders:date:${selected}`, () => api.adminOrders({ date: selected }))

  const day = useMemo(
    () => (monthQ.data ?? []).find((x) => x.date === selected),
    [monthQ.data, selected],
  )
  const dayMap = useMemo(() => {
    const map = new Map<string, ScheduleDay>()
    for (const d of monthQ.data ?? []) map.set(d.date, d)
    return map
  }, [monthQ.data])

  const manual = windowsQ.data?.windows ?? []
  const baseWindows: ScheduleWindow[] = useMemo(() => {
    if (manual.length) return manual
    return (day?.slots ?? []).map((x) => ({ start: x.start, end: x.end, capacity: x.capacity }))
  }, [manual, day?.slots])
  const windows = draft ?? baseWindows
  const isRest = day?.status === 'rest'

  const save = useMutation(
    async (next: ScheduleWindow[]) => {
      // 注意：PUT /windows 只认 {start,end,capacity}；api.adminWindows 已把 GET 的
      // startTime/endTime 映射成 start/end，这里再 normalize 一次去重排序即可。
      // 这里只写「时段」，绝不改 day.kind：日型只在「正片日/场照日/未指定」按钮和
      // 「套用模板」点击时显式设置（见 seedPreset/toggleKind），否则任何一次保存
      // 都会把当天的日型顺手改掉。
      await api.replaceWindows({ date: selected, photographer, windows: normalizeWindows(next) })
      return true
    },
    {
      invalidates: 'schedule',
      // 以前没有 onError，后端 400 被 useMutation 静默吞掉，点保存像是没反应
      onError: (m) => Alert.alert('保存排期失败', m),
    },
  )

  function changeMonth(delta: number) {
    const next = addMonths(month, delta)
    setMonth(next)
    setSelected(`${next}-01`)
    setDraft(null)
    setDraftPreset(null)
  }

  function changeDate(date: string) {
    if (!date) return
    setSelected(date)
    setDraft(null)
    setDraftPreset(null)
  }

  async function persist(next: ScheduleWindow[]) {
    const done = await save.run(next)
    if (done) {
      setDraft(null)
      setDraftPreset(null)
      windowsQ.reload()
      monthQ.reload()
    }
  }

  /**
   * 套用模版 = 换下面的「时段」+ 同时切换当天的业务类型（日型）。
   * 2026-12-06 用户反馈：以前套模板只换时段、不改日型，切到正片/场照模版后当天
   * 还是旧日型。现在点模版就 PATCH 日型；手改时段 / 切日期 / 保存草稿都不碰 kind。
   */
  async function seedPreset(kind: ServiceType) {
    setDraftPreset(kind)
    setDraft(kind === 'zhengpian' ? PRESET_ZHENGPIAN : PRESET_CHANGZHAO)
    try {
      if (kind === 'zhengpian') await api.setScheduleDayKind(selected, photographer, 'zhengpian')
      else await api.setScheduleDayKind(selected, photographer, 'changzhao')
      monthQ.reload()
    } catch (e) {
      Alert.alert('切换当天业务类型失败', (e as Error).message)
    }
  }

  async function toggleKind(kind: ServiceType | null) {
    try {
      await api.setScheduleDayKind(selected, photographer, kind)
      monthQ.reload()
    } catch (e) {
      Alert.alert('设置失败', (e as Error).message)
    }
  }

  async function oneKeyRest() {
    Alert.alert('一键当日休息', `把 ${dateLabel(selected)} 设为休息日，客户将无法预约。`, [
      { text: '取消', style: 'cancel' },
      {
        text: '确认休息',
        style: 'destructive',
        onPress: async () => {
          try {
            await api.setScheduleDay({ date: selected, photographer, status: 'rest' })
            monthQ.reload()
          } catch (e) {
            const msg = (e as Error).message
            if (!msg.includes('还有')) return Alert.alert('设置失败', msg)
            Alert.alert('这天还有未结束的订单', `${msg}\n\n确加强制关闭吗？强关后客户仍会看到已付定金的订单。`, [
              { text: '取消', style: 'cancel' },
              {
                text: '强制关闭',
                style: 'destructive',
                onPress: async () => {
                  try {
                    await api.setScheduleDay({ date: selected, photographer, status: 'rest', force: true })
                    monthQ.reload()
                  } catch (err) {
                    Alert.alert('设置失败', (err as Error).message)
                  }
                },
              },
            ])
          }
        },
      },
    ])
  }

  async function oneKeyOpen() {
    Alert.alert('设为开放', `把 ${dateLabel(selected)} 重新开放预约？`, [
      { text: '取消', style: 'cancel' },
      {
        text: '设为开放',
        onPress: async () => {
          try {
            await api.setScheduleDay({ date: selected, photographer, status: 'open' })
            monthQ.reload()
          } catch (e) {
            Alert.alert('设置失败', (e as Error).message)
          }
        },
      },
    ])
  }

  function openAdd() {
    setAddError(null)
    setAddOpen(true)
    setAddStart('10:00')
    setAddEnd('12:00')
  }

  function confirmAdd() {
    if (minutesOf(addEnd) <= minutesOf(addStart)) {
      setAddError('结束时间必须晚于开始时间')
      return
    }
    const target: ScheduleWindow = { start: addStart, end: addEnd }
    const conflict = findConflict(windows, target)
    if (conflict) {
      setAddError(`与已有排期冲突：${conflict.start}-${conflict.end}`)
      return
    }
    setDraft(normalizeWindows([...windows, target]))
    setAddOpen(false)
  }

  async function removeWindow(target: ScheduleWindow) {
    const next = windows.filter((w) => !(w.start === target.start && w.end === target.end))
    if (draft) {
      setDraft(next)
      return
    }
    await persist(next)
  }

  const monthCellsList = useMemo(() => monthCells(month), [month])
  const today = todayStr()
  const allOrders = ordersAllQ.data ?? []
  const dateOrders = ordersDateQ.data ?? []
  const shownOrders = orderScope === 'all' ? allOrders : dateOrders
  // 同名客户才补手机尾号（周亦然 · 3797），算一次给所有卡片共用
  const shownTails = useMemo(() => nameTails(shownOrders), [shownOrders])
  const remainHours = day?.remainMin ? Math.round((day.remainMin / 60) * 10) / 10 : null

  return (
    <Screen onRefresh={() => { monthQ.reload(); windowsQ.reload(); ordersAllQ.reload() }} refreshing={monthQ.loading}>
      <PageHeader
        icon="schedule"
        title="档期管理"
        subtitle={`${PHOTOGRAPHER_LABELS[photographer]} · ${isRest ? '休息日' : '开放预约'}`}
        right={
          <Button
            title="补录订单"
            icon="plus"
            size="md"
            variant="primary"
            onPress={() => router.push('/(app)/orders/create')}
          />
        }
      />

      {isAdmin ? (
        <Segmented
          options={[
            { value: 'qinglin' as const, label: '青麟' },
            { value: 'xiaqi' as const, label: '夏七' },
          ]}
          value={photographer}
          onChange={(v) => {
            setPhotographer(v)
            setDraft(null)
          }}
        />
      ) : null}

      <Card style={{ gap: s.sm }}>
        <View style={styles.monthNav}>
          <Pressable onPress={() => changeMonth(-1)} hitSlop={10} style={styles.navBtn}>
            <Icon name="chevron-left" size={20} color={c.ink2} />
          </Pressable>
          <Text style={styles.monthTitle}>{monthTitle(month)}</Text>
          <Pressable onPress={() => changeMonth(1)} hitSlop={10} style={styles.navBtn}>
            <Icon name="chevron-right" size={20} color={c.ink2} />
          </Pressable>
        </View>
        <View style={styles.weekRow}>
          {WEEK.map((w) => (
            <Text key={w} style={styles.weekText}>
              {w}
            </Text>
          ))}
        </View>
        <View style={styles.grid}>
          {monthCellsList.map((date, idx) => {
            const cell = date ? dayMap.get(date) : undefined
            const isToday = date === today
            const isSelected = date === selected
            const kind = cell?.kind ?? cell?.mode ?? null
            return (
              <Pressable
                key={`${date || 'blank'}-${idx}`}
                style={styles.cell}
                onPress={() => date && changeDate(date)}
                disabled={!date}
              >
                {date ? (
                  <>
                    {kind ? (
                      <View
                        style={[
                          styles.kindBadge,
                          { backgroundColor: kind === 'zhengpian' ? a.primary : c.warning },
                        ]}
                      >
                        <Text style={styles.kindBadgeText}>{kind === 'zhengpian' ? '正' : '场'}</Text>
                      </View>
                    ) : null}
                    <View
                      style={[
                        styles.dayCircle,
                        isSelected && { backgroundColor: a.primary, borderColor: a.primary },
                        !isSelected && isToday && { borderColor: a.primary },
                      ]}
                    >
                      <Text
                        style={[
                          styles.dayText,
                          isSelected && { color: a.primaryInk, fontWeight: '700' },
                        ]}
                      >
                        {Number(date.slice(-2))}
                      </Text>
                    </View>
                    <View
                      style={[
                        styles.dot,
                        {
                          backgroundColor:
                            cell?.status === 'full'
                              ? c.danger
                              : cell?.status === 'rest'
                                ? c.border
                                : cell?.status === 'open'
                                  ? a.primary
                                  : c.border,
                        },
                      ]}
                    />
                  </>
                ) : null}
              </Pressable>
            )
          })}
        </View>
        <View style={styles.legend}>
          <Legend color={a.primary} label="有档期" />
          <Legend color={c.warning} label="场照" />
          <Legend color={c.danger} label="已满" />
          <Legend color={c.border} label="休息" />
        </View>
      </Card>

      {monthQ.error ? <ErrorView message={monthQ.error} onRetry={monthQ.reload} /> : null}

      <View style={styles.dateRow}>
        <Text style={styles.dateText}>{dateLabel(selected)}</Text>
        {remainHours != null ? <Text style={styles.remainText}>剩余可约 {remainHours} 小时</Text> : null}
      </View>

      <Segmented
        options={[
          { value: 'schedule' as const, label: `排期时段${windows.length ? ` ${windows.length}` : ''}` },
          { value: 'orders' as const, label: `订单 ${dateOrders.length}` },
        ]}
        value={tab}
        onChange={setTab}
      />

      {tab === 'schedule' ? (
        <View style={{ gap: s.md }}>
          <Card style={{ gap: s.md }}>
            <SectionTitle
              title="当天业务类型设定"
              action={
                <Text style={{ fontSize: 12, color: c.muted }}>
                  {day?.kind === 'zhengpian' ? '正片·外拍' : day?.kind === 'changzhao' ? '场照·漫展' : '未指定'}
                </Text>
              }
            />
            <Segmented
              options={[
                { value: 'zhengpian' as const, label: '正片日' },
                { value: 'changzhao' as const, label: '场照日' },
                { value: 'none' as const, label: '未指定' },
              ]}
              value={day?.kind ?? 'none'}
              onChange={(v) => void toggleKind(v === 'none' ? null : v)}
            />
            {/* 定位只在「场照日（漫展）」有意义；正片/影棚日不显示，避免用户以为正片也要定位 */}
            {day?.kind === 'changzhao' && day?.location ? (
              <Inset>
                <Text style={styles.locationText}>📍 {day.location}</Text>
              </Inset>
            ) : null}
            <View style={styles.actionRow}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Button title="一键当日休息" variant="default" onPress={() => void oneKeyRest()} />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Button title="一键当日开放" variant="default" onPress={() => void oneKeyOpen()} />
              </View>
            </View>
            <Hint>
              「休息」= 当天不可约；「开放」= 恢复按营业时间自动切分。已满由「营业时长 − 已排订单占用」自动计算。
            </Hint>
            <View style={styles.templateRow}>
              <Pressable
                style={[
                  styles.template,
                  draftPreset === 'zhengpian' && { borderColor: a.primary, backgroundColor: a.primarySoft },
                ]}
                onPress={() => void seedPreset('zhengpian')}
              >
                <Text style={styles.templateTitle}>正片模版</Text>
                <Text style={styles.templateHint} numberOfLines={2}>10:00-18:00 每 2 小时共 4 档</Text>
              </Pressable>
              <Pressable
                style={[
                  styles.template,
                  draftPreset === 'changzhao' && { borderColor: a.primary, backgroundColor: a.primarySoft },
                ]}
                onPress={() => void seedPreset('changzhao')}
              >
                <Text style={styles.templateTitle}>场照模版</Text>
                <Text style={styles.templateHint}>10:00-16:30 每半小时共 13 档</Text>
              </Pressable>
            </View>
            <Hint>
              套用模版 = 换下面的「时段」并切换当天日型（正片模版→正片日、场照模版→场照日）；时段等你点「确认」才写入，日型点模版立即生效。
            </Hint>
          </Card>

          <SectionTitle
            title={`当前日期排期（${windows.length} 个时段）`}
            action={<Button title="添加排期" icon="plus" onPress={openAdd} />}
          />

          {isRest ? (
            <Inset>
              <Text style={styles.restText}>当天为休息日，不开放预约</Text>
            </Inset>
          ) : null}

          {windowsQ.loading ? <Loading /> : null}

          {windows.length === 0 && !windowsQ.loading ? (
            <Card style={styles.emptyCard}>
              <Icon name="clock" size={30} color={c.muted} />
              <Text style={styles.emptyTitle}>当日暂无手排时段</Text>
              <Text style={styles.emptyHint}>
                没有手排时段时，预约页按「营业时间 + 套系时长」自动切分。需要固定时段请点上方「正片/场照模版」或「添加排期」。
              </Text>
            </Card>
          ) : null}

          {windows.map((w) => {
            const slot = day?.slots?.find((x) => x.start === w.start)
            const full = slot ? slot.booked >= slot.capacity : false
            const kind = draftPreset ?? day?.kind ?? day?.mode ?? null
            return (
              <View key={`${w.start}-${w.end}`} style={styles.slotCard}>
                <View style={styles.slotTop}>
                  <Icon name="clock" size={16} color={c.ink2} />
                  <Text style={styles.slotTime}>
                    {w.start} - {w.end}
                  </Text>
                  {kind ? (
                    <View
                      style={[
                        styles.slotKind,
                        { borderColor: kind === 'zhengpian' ? a.primary : c.warning },
                      ]}
                    >
                      <Text
                        style={[
                          styles.slotKindText,
                          { color: kind === 'zhengpian' ? a.primary : c.warning },
                        ]}
                      >
                        {kind === 'zhengpian' ? '正片' : '场照'}
                      </Text>
                    </View>
                  ) : null}
                  <View style={{ flex: 1 }} />
                  <Pressable onPress={() => void removeWindow(w)} hitSlop={8} style={styles.trashBtn}>
                    <Icon name="trash" size={16} color={c.danger} />
                  </Pressable>
                </View>
                <View style={styles.slotBottom}>
                  <Text style={[styles.slotState, { color: full ? c.danger : c.success }]}>
                    {full ? '已满' : '开放中'}
                  </Text>
                  {w.capacity ? (
                    <Text style={styles.slotCapacity}>容量 {w.capacity} 场</Text>
                  ) : (
                    <Text style={styles.slotCapacity}>容量按套系时长自动</Text>
                  )}
                  {slot ? (
                    <Text style={styles.slotCapacity}>
                      · 已约 {slot.booked}/{slot.capacity}
                    </Text>
                  ) : null}
                </View>
              </View>
            )
          })}

          {draft ? (
            <View style={styles.draftActions}>
              <View style={{ flex: 1 }}>
                <Button
                  title={save.busy ? '保存中…' : '确认'}
                  icon="check-circle"
                  variant="primary"
                  loading={save.busy}
                  onPress={() => void persist(windows)}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Button
                  title="取消"
                  icon="rotate-ccw"
                  onPress={() => {
                    setDraft(null)
                    setDraftPreset(null)
                  }}
                />
              </View>
            </View>
          ) : null}
        </View>
      ) : (
        <View style={{ gap: s.md }}>
          <Segmented
            options={[
              { value: 'all' as const, label: `全部订单 ${allOrders.length}` },
              { value: 'date' as const, label: `当日订单 ${dateOrders.length}` },
            ]}
            value={orderScope}
            onChange={setOrderScope}
          />
          <Hint>
            {orderScope === 'all' ? '展示所有历史与当前订单' : `仅看 ${dateLabel(selected)}`}
          </Hint>
          {shownOrders.length === 0 ? (
            <Empty
              title={orderScope === 'all' ? '暂无任何订单' : '当日暂无订单'}
              description="线下接单可以点这里的按钮补录"
              actionTitle="补录订单"
              onAction={() => router.push('/(app)/orders/create')}
            />
          ) : (
            shownOrders.map((o) => (
              <OrderCard
                key={o.id}
                order={o}
                nameTail={shownTails.get(o.id)}
                onPress={() => router.push(`/(app)/orders/${o.id}`)}
              />
            ))
          )}
        </View>
      )}

      <Sheet
        open={addOpen}
        title={`添加排期 · ${selected}`}
        onClose={() => setAddOpen(false)}
        footer={
          <View style={styles.actionRow}>
            <View style={{ flex: 1 }}>
              <Button title="取消" onPress={() => setAddOpen(false)} />
            </View>
            <View style={{ flex: 1 }}>
              <Button title="确认添加" variant="primary" onPress={confirmAdd} />
            </View>
          </View>
        }
      >
        <Text style={styles.sheetLabel}>开始时间</Text>
        <Segmented
          scroll
          options={TIME_SLOTS.map((t) => ({ value: t, label: t }))}
          value={addStart}
          onChange={(v) => {
            setAddStart(v)
            setAddError(null)
            if (minutesOf(addEnd) <= minutesOf(v)) setAddEnd(TIME_SLOTS[TIME_SLOTS.indexOf(v) + 2] ?? '23:00')
          }}
        />
        <Text style={styles.sheetLabel}>结束时间</Text>
        <Segmented
          scroll
          options={TIME_SLOTS.filter((t) => minutesOf(t) > minutesOf(addStart)).map((t) => ({
            value: t,
            label: t,
          }))}
          value={addEnd}
          onChange={(v) => {
            setAddEnd(v)
            setAddError(null)
          }}
        />
        {addError ? <Text style={styles.addError}>{addError}</Text> : null}
      </Sheet>
    </Screen>
  )
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <View style={styles.legendItem}>
      <View style={[styles.legendDot, { backgroundColor: color }]} />
      <Text style={styles.legendText}>{label}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  monthNav: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  navBtn: { padding: s.xs },
  monthTitle: { fontSize: 16, fontWeight: '700', color: c.ink },
  weekRow: { flexDirection: 'row' },
  weekText: { width: '14.2857%', textAlign: 'center', fontSize: 11, color: c.muted, paddingVertical: 4 },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: {
    width: '14.2857%',
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 6,
  },
  dayCircle: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayText: { fontSize: 13, color: c.ink },
  dot: { width: 4, height: 4, borderRadius: 2, marginTop: 3 },
  kindBadge: {
    position: 'absolute',
    top: 2,
    right: 6,
    minWidth: 13,
    height: 13,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 2,
    zIndex: 2,
  },
  kindBadgeText: { fontSize: 8, color: c.white, fontWeight: '700' },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: s.md, justifyContent: 'center', marginTop: s.sm },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  legendDot: { width: 6, height: 6, borderRadius: 3 },
  legendText: { fontSize: 11, color: c.muted },
  dateRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  dateText: { fontSize: 15, fontWeight: '600', color: c.ink },
  remainText: { fontSize: 12, color: c.muted },
  actionRow: { flexDirection: 'row', gap: s.md, alignItems: 'stretch' },
  templateRow: { flexDirection: 'row', gap: s.md, alignItems: 'stretch' },
  template: {
    flex: 1,
    minWidth: 0,
    minHeight: 84,
    justifyContent: 'center',
    borderRadius: r.md,
    borderWidth: 1,
    borderColor: c.border,
    padding: s.md,
    backgroundColor: c.cardDeep,
    gap: 2,
  },
  templateTitle: { fontSize: 13, fontWeight: '700', color: c.ink },
  templateHint: { fontSize: 11, color: c.muted },
  locationText: { fontSize: 12, color: c.ink2 },
  restText: { fontSize: 12, color: c.muted },
  emptyCard: { alignItems: 'center', gap: s.sm, paddingVertical: s.xl },
  emptyTitle: { fontSize: 14, fontWeight: '700', color: c.ink },
  emptyHint: { fontSize: 12, color: c.muted, textAlign: 'center', lineHeight: 18 },
  slotCard: {
    borderRadius: r.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
    backgroundColor: c.card,
    padding: s.md,
    gap: s.sm,
  },
  slotTop: { flexDirection: 'row', alignItems: 'center', gap: s.sm },
  slotTime: { fontSize: 14, fontWeight: '700', color: c.ink },
  slotKind: { borderWidth: 1, borderRadius: r.sm, paddingHorizontal: 6, paddingVertical: 1 },
  slotKindText: { fontSize: 10, fontWeight: '600' },
  trashBtn: { padding: 4 },
  slotBottom: { flexDirection: 'row', alignItems: 'center', gap: s.sm, paddingTop: s.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border },
  slotState: { fontSize: 12, fontWeight: '600' },
  slotCapacity: { fontSize: 11, color: c.muted },
  draftActions: { flexDirection: 'row', gap: s.md },
  sheetLabel: { fontSize: 13, fontWeight: '600', color: c.ink2 },
  addError: { fontSize: 12, color: c.danger },
})
