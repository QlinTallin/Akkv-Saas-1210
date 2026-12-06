import { useMemo, useState } from 'react'
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native'
import { useRouter } from 'expo-router'
import { api } from '@/api'
import type { Photographer, ScheduleDay, ScheduleTemplate, ScheduleWindow, ServiceType } from '@/api/types'
import { useAuth } from '@/auth/AuthProvider'
import { Button } from '@/components/ui/Button'
import { Card, Inset } from '@/components/ui/Card'
import { Field } from '@/components/ui/Field'
import { Icon } from '@/components/ui/Icon'
import { PageHeader, SectionTitle, Hint } from '@/components/ui/Section'
import { Segmented } from '@/components/ui/Segmented'
import { Sheet } from '@/components/ui/Sheet'
import { ErrorView, Loading } from '@/components/ui/States'
import { Screen } from '@/components/ui/Screen'
import { useMutation, useQuery } from '@/hooks/useQuery'
import {
  TIME_SLOTS,
  PRESET_ZHENGPIAN,
  PRESET_CHANGZHAO,
  findConflict,
  hhmmOf,
  minutesOf,
  normalizeWindows,
} from '@/lib/time-slots'
import { calendarCells, dateLabel, monthTitle, addMonths, todayStr, weekdayHeaders } from '@/lib/format'
import { c, r, s } from '@/theme/tokens'
import { useAccent } from '@/theme/ThemeProvider'

const PHOTOGRAPHER_LABELS: Record<Photographer, string> = { qinglin: '青麟', xiaqi: '夏七' }
const WEEK = weekdayHeaders()

/** 默认营业参数（与后端 services/schedule.ts 的 DEFAULT_HOURS 一致，接口没配时兜底） */
const DEFAULT_HOURS = {
  opensAt: '10:00',
  closesAt: '19:00',
  defaultDurationMin: 120,
  defaultBufferMin: 30,
}

/**
 * 按「营业时间 + 默认套系时长 + 缓冲」切出当天全部可约时段。
 * 与后端 lib/slots.ts 的 generateSlots 同一套规则：从开门时间起，每档 durationMin，
 * 档与档之间留 bufferMin，最后一档必须在关门前结束。
 */
function autoWindows(
  hours: { opensAt: string; closesAt: string; defaultDurationMin: number; defaultBufferMin: number },
  capacity: number,
): ScheduleWindow[] {
  const out: ScheduleWindow[] = []
  const duration = Math.max(1, Math.floor(hours.defaultDurationMin))
  const buffer = Math.max(0, Math.floor(hours.defaultBufferMin))
  let cursor = minutesOf(hours.opensAt)
  const close = minutesOf(hours.closesAt)
  // 上限 20 与后端 PUT /api/admin/windows 的 z.array().max(20) 对齐
  while (cursor + duration <= close && out.length < 20) {
    out.push({ start: hhmmOf(cursor), end: hhmmOf(cursor + duration), capacity })
    cursor += duration + buffer
  }
  return out
}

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
  const [draft, setDraft] = useState<ScheduleWindow[] | null>(null)
  const [draftPreset, setDraftPreset] = useState<ServiceType | null>(null)
  const [addOpen, setAddOpen] = useState(false)
  const [addStart, setAddStart] = useState('10:00')
  const [addEnd, setAddEnd] = useState('12:00')
  const [addError, setAddError] = useState<string | null>(null)
  // 场照日地点：null = 跟随后端 day.location，非 null = 用户正在改
  const [locDraft, setLocDraft] = useState<string | null>(null)
  const [tplOpen, setTplOpen] = useState(false)
  const [tplName, setTplName] = useState('')
  const [tplLocation, setTplLocation] = useState('')
  const [tplEditingId, setTplEditingId] = useState<string | null>(null)
  const [tplBusy, setTplBusy] = useState(false)
  const [fullBusy, setFullBusy] = useState(false)

  const monthQ = useQuery(`schedule:${photographer}:${month}`, () => api.adminSchedules(month, photographer))
  const windowsQ = useQuery(`windows:${photographer}:${selected}`, () => api.adminWindows(selected, photographer))
  const templatesQ = useQuery('schedule:templates', () => api.scheduleTemplates())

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
    setLocDraft(null)
  }

  function changeDate(date: string) {
    if (!date) return
    setSelected(date)
    setDraft(null)
    setDraftPreset(null)
    setLocDraft(null)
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

  /**
   * 场照日地点：直接落库 schedule_days.location（2026-12-06 起后端 PATCH 支持）。
   * 不是"只回填界面"的提醒——正片/影棚日不显示这个输入。
   */
  async function saveLocation() {
    const next = (locDraft ?? day?.location ?? '').trim()
    try {
      await api.setScheduleDayLocation(selected, photographer, next || null)
      setLocDraft(null)
      monthQ.reload()
    } catch (e) {
      Alert.alert('保存地点失败', (e as Error).message)
    }
  }

  /** 套用后端模板：换时段 + 模板带地点就同时把当天地点落库；日型仍由用户自己定 */
  async function applyTemplate(t: ScheduleTemplate) {
    setDraft(t.windows.map((w) => ({ start: w.start, end: w.end, capacity: w.capacity })))
    setDraftPreset(null)
    setTplOpen(false)
    if (t.location) {
      setLocDraft(null)
      try {
        await api.setScheduleDayLocation(selected, photographer, t.location)
        monthQ.reload()
      } catch (e) {
        Alert.alert('写入当天地点失败', (e as Error).message)
      }
    }
  }

  function openTplManager() {
    resetTplForm()
    setTplOpen(true)
  }

  function resetTplForm() {
    setTplName('')
    setTplLocation('')
    setTplEditingId(null)
  }

  function beginEditTemplate(t: ScheduleTemplate) {
    setTplEditingId(t.id)
    setTplName(t.name)
    setTplLocation(t.location ?? '')
  }

  /** 保存模板 = 名称 + 地点 + 当前时段（草稿优先）；编辑态则更新原模板 */
  async function submitTemplate() {
    const name = tplName.trim()
    if (!name) return Alert.alert('请填模板名称')
    const list = (draft ?? windows).map((w) => ({
      start: w.start,
      end: w.end,
      capacity: w.capacity ?? 1,
    }))
    if (!list.length) return Alert.alert('当前没有可保存的时段', '先添加排期或套用一次模版')
    setTplBusy(true)
    try {
      if (tplEditingId) {
        await api.updateScheduleTemplate(tplEditingId, {
          name,
          location: tplLocation.trim() || null,
          windows: list,
        })
      } else {
        await api.createScheduleTemplate({
          name,
          photographer,
          location: tplLocation.trim() || null,
          windows: list,
        })
      }
      resetTplForm()
      templatesQ.reload()
    } catch (e) {
      Alert.alert('保存模板失败', (e as Error).message)
    } finally {
      setTplBusy(false)
    }
  }

  async function removeTemplate(t: ScheduleTemplate) {
    Alert.alert('删除模板', `确定删除「${t.name}」？`, [
      { text: '取消', style: 'cancel' },
      {
        text: '删除',
        style: 'destructive',
        onPress: async () => {
          try {
            await api.deleteScheduleTemplate(t.id)
            if (tplEditingId === t.id) resetTplForm()
            templatesQ.reload()
          } catch (e) {
            Alert.alert('删除失败', (e as Error).message)
          }
        },
      },
    ])
  }

  async function oneKeyRest() {
    Alert.alert(
      '一键当日休息',
      `把 ${dateLabel(selected)} 设为休息日吗？\n\n休息＝这天不接单，客户看不到可约时段。（若只想让客户看到「已满」，请用右边的「一键当日已满」。）`,
      [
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

  /**
   * 一键当日已满：把当天所有可约空位都占掉 —— 写 schedule_windows 且每档 capacity=0。
   * 语义与「一键当日休息」不同：休息是客户看不到可约时段（status=rest）；
   * 已满是客户看得到时段、但一档也约不上（capacity=0）。
   * 当天已有手排时段时全部置 0；没有手排时按营业时间自动切分后再全部置 0。
   */
  async function oneKeyFull() {
    let hours = DEFAULT_HOURS
    try {
      const settings = await api.adminSettings()
      const bh = settings.businessHours
      if (bh) {
        hours = {
          opensAt: bh.opensAt || DEFAULT_HOURS.opensAt,
          closesAt: bh.closesAt || DEFAULT_HOURS.closesAt,
          defaultDurationMin:
            Number(bh.defaultDurationMin) > 0 ? Number(bh.defaultDurationMin) : DEFAULT_HOURS.defaultDurationMin,
          defaultBufferMin:
            Number(bh.defaultBufferMin) >= 0 ? Number(bh.defaultBufferMin) : DEFAULT_HOURS.defaultBufferMin,
        }
      }
    } catch {
      // 营业参数拉不到就用默认值，不能让「已满」按钮失效
    }
    // 已有手排时段 → 全部置 0；没有 → 按营业时间自动切分
    const next: ScheduleWindow[] = (manual.length ? manual : autoWindows(hours, 0)).map((w) => ({
      start: w.start,
      end: w.end,
      capacity: 0,
    }))
    if (!next.length) {
      Alert.alert('无法设为已满', '这天没有可生成的时段，先检查「营业与规则」里的营业时间')
      return
    }
    setFullBusy(true)
    try {
      await api.replaceWindows({ date: selected, photographer, windows: normalizeWindows(next) })
      setDraft(null)
      setDraftPreset(null)
      windowsQ.reload()
      monthQ.reload()
    } catch (e) {
      Alert.alert('设为已满失败', (e as Error).message)
    } finally {
      setFullBusy(false)
    }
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
  const templates = templatesQ.data ?? []
  const remainHours = day?.remainMin ? Math.round((day.remainMin / 60) * 10) / 10 : null

  return (
    <Screen onRefresh={() => { monthQ.reload(); windowsQ.reload() }} refreshing={monthQ.loading}>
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
            const dayRest = cell?.status === 'rest'
            // 2026-12-06 用户反馈：休息日格子还顶着「正/场」日型角标，看不出这天不接单。
            // 规则：rest → 只画「休」，不画任何日型字标；否则 正/场 优先看 kind/mode，
            // 都没配但营业且当天有地点（整月漫展带出来的 location）时显示「场」。
            const kind = dayRest ? null : (cell?.kind ?? cell?.mode ?? null)
            const fieldDay = !dayRest && !kind && cell?.status === 'open' && Boolean(cell?.location)
            const badgeText = dayRest
              ? '休'
              : kind === 'zhengpian'
                ? '正'
                : kind === 'changzhao' || fieldDay
                  ? '场'
                  : null
            const badgeColor = dayRest ? c.muted : kind === 'zhengpian' ? a.primary : c.warning
            return (
              <Pressable
                key={`${date || 'blank'}-${idx}`}
                style={styles.cell}
                onPress={() => date && changeDate(date)}
                disabled={!date}
              >
                {date ? (
                  <>
                    {badgeText ? (
                      <View style={[styles.kindBadge, { backgroundColor: badgeColor }]}>
                        <Text style={styles.kindBadgeText}>{badgeText}</Text>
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
            {/* 地点只在「场照日（漫展）」有意义：直接写 schedule_days.location 落库，正片/影棚日不显示 */}
            {day?.kind === 'changzhao' ? (
              <View style={styles.locRow}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Field
                    label="场照地点"
                    value={locDraft ?? day?.location ?? ''}
                    onChange={setLocDraft}
                    placeholder="如 国家会展中心 / 朝阳公园·北门"
                    maxLength={128}
                  />
                </View>
                <Button title="保存" size="md" onPress={() => void saveLocation()} />
              </View>
            ) : null}
            <View style={styles.actionRow}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Button title="一键当日休息" variant="default" onPress={() => void oneKeyRest()} />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Button
                  title="一键当日已满"
                  variant="default"
                  loading={fullBusy}
                  onPress={() =>
                    Alert.alert(
                      '一键当日已满',
                      `把 ${dateLabel(selected)} 的当天所有时段都占满吗？\n\n已满＝这天所有时段都占满，客户看得到时段但约不上。` +
                        (isRest ? '\n\n（这天当前是休息日，确认后会改为「已满」：客户能看到时段、但约不上。）' : ''),
                      [
                        { text: '取消', style: 'cancel' },
                        { text: '确认已满', style: 'destructive', onPress: () => void oneKeyFull() },
                      ],
                    )
                  }
                />
              </View>
            </View>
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

            {/* 后端模板：带地点的模板套用时会把地点同时写进当天 */}
            {templates.map((t) => (
              <Pressable key={t.id} style={styles.tplRow} onPress={() => void applyTemplate(t)}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.tplName} numberOfLines={1}>
                    {t.name}
                  </Text>
                  <Text style={styles.tplHint} numberOfLines={1}>
                    {t.windows.length} 档{t.location ? ` · ${t.location}` : ' · 未设地点'}
                  </Text>
                </View>
                <Text style={styles.tplApply}>套用</Text>
              </Pressable>
            ))}
            <Button title="模板管理" icon="settings" block onPress={openTplManager} />
            <Hint>时段要点「确认」才会写入；套用模板时若模板带地点，会同时写入当天地点。</Hint>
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
              <Text style={styles.emptyTitle}>当日暂无手排时段 · 按营业时长自动切分</Text>
            </Card>
          ) : null}

          {windows.map((w) => {
            const slot = day?.slots?.find((x) => x.start === w.start)
            // capacity=0 = 商家把这一档标成「已满」（一键当日已满写进来的）；
            // 月接口不返回 slots，所以不能只看 booked/capacity，否则会显示成「开放中」。
            const capped = typeof w.capacity === 'number' && w.capacity <= 0
            const full = capped || (slot ? slot.booked >= slot.capacity : false)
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
                  {capped ? (
                    <Text style={styles.slotCapacity}>容量 0 场 · 已满不接单</Text>
                  ) : w.capacity ? (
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

      {/* 模板管理：名称 / 地点 / 时段（取当前排期）都能改；地点是落库字段，不是提醒 */}
      <Sheet
        open={tplOpen}
        title="模板管理"
        onClose={() => setTplOpen(false)}
        footer={
          <View style={styles.actionRow}>
            <View style={{ flex: 1 }}>
              <Button title="关闭" onPress={() => setTplOpen(false)} />
            </View>
            <View style={{ flex: 1 }}>
              <Button
                title={tplEditingId ? '保存修改' : '存为模板'}
                variant="primary"
                loading={tplBusy}
                onPress={() => void submitTemplate()}
              />
            </View>
          </View>
        }
      >
        <Field label="模板名称" value={tplName} onChange={setTplName} placeholder="如 漫展三段" maxLength={20} />
        <Field
          label="地点（可选）"
          value={tplLocation}
          onChange={setTplLocation}
          placeholder="如 国家会展中心"
          maxLength={120}
          hint="套用模板时会一起写进当天地点"
        />
        <Text style={styles.sheetLabel}>
          {tplEditingId ? '编辑中' : '时段取当前排期'} · {(draft ?? windows).length} 档
        </Text>
        {tplEditingId ? <Button title="取消编辑" onPress={resetTplForm} /> : null}
        <SectionTitle title={`已有模板（${templates.length}）`} />
        {templates.map((t) => (
          <View key={t.id} style={styles.tplRow}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.tplName} numberOfLines={1}>
                {t.name}
              </Text>
              <Text style={styles.tplHint} numberOfLines={1}>
                {t.windows.length} 档{t.location ? ` · ${t.location}` : ' · 未设地点'}
              </Text>
            </View>
            <Button title="编辑" size="md" onPress={() => beginEditTemplate(t)} />
            <Button title="删除" size="md" variant="danger" onPress={() => void removeTemplate(t)} />
          </View>
        ))}
        {templates.length === 0 ? <Text style={styles.restText}>还没有模板，填名称和地点后点「存为模板」</Text> : null}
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
  locRow: { flexDirection: 'row', gap: s.sm, alignItems: 'flex-end' },
  tplRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s.sm,
    minHeight: 48,
    borderRadius: r.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.cardDeep,
    paddingHorizontal: s.md,
    paddingVertical: s.sm,
  },
  tplName: { fontSize: 13, fontWeight: '700', color: c.ink },
  tplHint: { fontSize: 11, color: c.muted },
  tplApply: { fontSize: 12, fontWeight: '700', color: c.primary },
  restText: { fontSize: 12, color: c.muted },
  emptyCard: { alignItems: 'center', gap: s.sm, paddingVertical: s.xl },
  emptyTitle: { fontSize: 14, fontWeight: '700', color: c.ink },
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
