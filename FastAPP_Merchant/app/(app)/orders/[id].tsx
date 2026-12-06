import * as ImagePicker from 'expo-image-picker'
import { useEffect, useState } from 'react'
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { api } from '@/api'
import { ApiError } from '@/api/http'
import type { ContentEquipment, EquipCheck, EquipRole, Order, OrderFile, OrderFull } from '@/api/types'
import { OrderActions } from '@/components/biz/OrderActions'
import { StageBar } from '@/components/biz/StageBar'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card, Inset } from '@/components/ui/Card'
import { Field } from '@/components/ui/Field'
import { Icon } from '@/components/ui/Icon'
import { Hint, SectionTitle } from '@/components/ui/Section'
import { Sheet } from '@/components/ui/Sheet'
import { ErrorView, Loading } from '@/components/ui/States'
import { Screen } from '@/components/ui/Screen'
import { invalidate, useQuery } from '@/hooks/useQuery'
import { apiErrorText, uploadErrorText } from '@/lib/errors'
import { dateLabel, hhmm, yuan } from '@/lib/format'
import { placeLine } from '@/lib/location'
import { deadlineMeta, fmtMd, fmtWhen, isYmd, overdueDays } from '@/lib/deadline'
import { ACTION, statusMeta } from '@/lib/order-status'
import { c, r, s } from '@/theme/tokens'
import { useAccent } from '@/theme/ThemeProvider'

const PHOTOGRAPHER: Record<string, string> = { qinglin: '青麟', xiaqi: '夏七' }
const SERVICE: Record<string, string> = { zhengpian: '正片', changzhao: '场照' }
const ROLE: Record<string, string> = { must: '必带', optional: '可选', spare: '备用' }
const CHECK_STATES: EquipCheck[] = ['none', 'packed', 'on_site', 'missing']
const CHECK_LABEL: Record<EquipCheck, string> = { none: '未勾选', packed: '已装包', on_site: '已到场', missing: '缺失' }
const FILE_KIND: Record<string, string> = {
  raw: '原片',
  retouch: '试修图',
  final: '成片',
  preview: '预览',
  plan: '方案',
  other: '其他',
}

// TODO(backend): 交付链接目前只有 orders.download_url 一个字段，没有「提取码 / 有效期」；
// 消息也没有「未读数」接口，这里只能展示全部消息。

export default function OrderDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const router = useRouter()
  const a = useAccent()
  const q = useQuery(`order:${id}`, () => api.orderFull(String(id)), { ttl: 8_000 })

  const [draft, setDraft] = useState<Record<string, EquipCheck>>({})
  const [equipOpen, setEquipOpen] = useState(false)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  // 交期：确认用直接保存，改期才弹 Sheet 填两个日期
  const [promiseOpen, setPromiseOpen] = useState(false)
  const [pSelect, setPSelect] = useState('')
  const [pDeliver, setPDeliver] = useState('')

  const full = q.data
  const order = full?.order

  useEffect(() => {
    if (!full) return
    const next: Record<string, EquipCheck> = {}
    for (const e of full.equipment) next[e.id] = e.check_state
    setDraft(next)
  }, [full])

  if (q.loading && !full) return <Screen><Loading /></Screen>
  if (q.error && !full) return <Screen><ErrorView message={q.error} onRetry={q.reload} /></Screen>
  if (!full || !order) return <Screen><ErrorView message="订单不存在" onRetry={q.reload} /></Screen>

  const meta = statusMeta(order.status)
  const toCollect = order.totalAmount - order.paidAmount

  // 拍摄计时卡：只对「今天要拍 / 已经打卡」的订单显示。
  // 拷卡完成时间后端有 copied_at；mark_shot 本身不写时间戳，所以最终时长退回操作日志里的 mark_shot 时间。
  const markShotAt = full.logs.find((l) => l.action === 'mark_shot')?.created_at
  const showTimer = order.status === 'waiting_shoot' || Boolean(order.startedAt)
  const dlMeta = deadlineMeta(order.deadlineState)
  const dlLate = overdueDays(order)

  function openPromise() {
    const o = order!
    setPSelect((o.selectDeadline ?? '').slice(0, 10))
    setPDeliver((o.deliverDeadline ?? '').slice(0, 10))
    setPromiseOpen(true)
  }

  async function savePromise(select: string, deliver: string) {
    if (!isYmd(select) || !isYmd(deliver)) {
      Alert.alert('日期格式不对', '请按 YYYY-MM-DD 填写，例如 2026-12-15')
      return
    }
    if (deliver < select) {
      Alert.alert('日期顺序不对', '交付截止不能早于选图截止')
      return
    }
    setBusy('promise')
    try {
      await api.promiseOrder(order!.id, { selectDeadline: select, deliverDeadline: deliver })
      invalidate('order:')
      invalidate('orders')
      await q.reload()
      setPromiseOpen(false)
      Alert.alert('交期已保存', '日期有变化会请客户重新确认一次。')
    } catch (e) {
      Alert.alert('保存失败', e instanceof Error ? e.message : '请重试')
    } finally {
      setBusy(null)
    }
  }

  /** 确认交期：沿用下单时自动算的两个日期（没算出来就先让店长补） */
  async function confirmPromise() {
    const o = order!
    if (!o.selectDeadline || !o.deliverDeadline) {
      Alert.alert('还没有交期', '这单没算出交期，请用「改期」手动填两个日期。')
      openPromise()
      return
    }
    await savePromise(o.selectDeadline.slice(0, 10), o.deliverDeadline.slice(0, 10))
  }

  async function saveEquipment() {
    setBusy('equip')
    try {
      // 真因：后端 CHECK_BODY 要求 items 至少 1 条且 id 必须 26 字符。
      // 以前没有设备时发 items:[]，后端直接 400「Array must contain at least 1 element(s)」。
      if (full!.equipment.length === 0) {
        Alert.alert('还没有计划设备', '先点右上角「编辑清单」把当天要携带的设备加进来，再逐项核对。')
        return
      }
      const items = full!.equipment.map((e) => ({
        id: e.id,
        state: draft[e.id] ?? e.check_state,
        note: draft[e.id] === 'missing' ? '手机端标记缺失' : undefined,
      }))
      await api.checkEquipment(order!.id, items)
      invalidate('order:')
      await q.reload()
      Alert.alert('已保存', '设备核对结果已同步到桌面端')
    } catch (e) {
      Alert.alert('保存失败', e instanceof Error ? e.message : '请重试')
    } finally {
      setBusy(null)
    }
  }

  async function pickFiles(kind: 'final' | 'retouch' | 'raw') {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync()
    if (!perm.granted) {
      Alert.alert('没有相册权限', '去系统设置里允许相册访问')
      return
    }
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      selectionLimit: 20,
      quality: 0.9,
    })
    if (res.canceled) return
    setBusy('files')
    try {
      for (let i = 0; i < res.assets.length; i += 1) {
        const asset = res.assets[i]
        const url = await api.upload(asset.uri)
        await api.addOrderFile(order!.id, {
          kind,
          name: asset.fileName ?? `${FILE_KIND[kind]}-${i + 1}.jpg`,
          url,
          size: asset.fileSize,
        })
      }
      invalidate('order:')
      await q.reload()
    } catch (e) {
      // 上传失败要说清是哪种：文件太大 / 格式不收 / 网络不通（后端 code 见 lib/errors.ts）
      Alert.alert('上传失败', uploadErrorText(e))
    } finally {
      setBusy(null)
    }
  }

  function confirmRemove(file: OrderFile) {
    Alert.alert('删除这个文件？', file.name, [
      { text: '取消', style: 'cancel' },
      {
        text: '删除',
        style: 'destructive',
        onPress: async () => {
          try {
            await api.deleteOrderFile(order!.id, file.id)
            invalidate('order:')
            await q.reload()
          } catch (e) {
            Alert.alert('删除失败', e instanceof Error ? e.message : '请重试')
          }
        },
      },
    ])
  }

  async function sendMessage() {
    const body = msg.trim()
    if (!body) return
    setBusy('msg')
    try {
      await api.addOrderMessage(order!.id, { body })
      setMsg('')
      invalidate('order:')
      await q.reload()
    } catch (e) {
      Alert.alert('发送失败', e instanceof Error ? e.message : '请重试')
    } finally {
      setBusy(null)
    }
  }

  async function finalize() {
    Alert.alert('确认完单？', '完单后订单进入「已交付」，客户侧会看到成片链接', [
      { text: '再等等', style: 'cancel' },
      {
        text: '确认完单',
        onPress: async () => {
          try {
            await api.finalizeOrder(order!.id)
            invalidate('orders')
            invalidate('order:')
            await q.reload()
          } catch (e) {
            Alert.alert('完单失败', e instanceof Error ? e.message : '先上传成片或填交付链接')
          }
        },
      },
    ])
  }

  return (
    <Screen onRefresh={q.reload} refreshing={q.loading}>
      <View style={styles.headerRow}>
        <Pressable onPress={() => router.back()} hitSlop={10} style={styles.back}>
          <Icon name="chevron-left" size={20} color={c.ink} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>订单详情</Text>
          <Text style={styles.sub}>
            {order.orderNo} · {order.contactName}
          </Text>
        </View>
        <Badge tone={meta.step === 1 ? 'primary' : 'muted'} label={meta.label} />
      </View>

      <Card style={{ gap: s.md }}>
        <StageBar status={order.status} />
        {/* 已取消时不重复：StageBar 的 cancelled 分支已经写了「订单已取消，档期与优惠券已释放」，
            再叠一行 ORDER_STAGE_HINT.cancelled 就是同一句话出现两次（用户 2026-12-06 反馈）。 */}
        {order.status === 'cancelled' ? null : <Text style={styles.sub}>{ORDER_STAGE_HINT[order.status]}</Text>}
      </Card>

      <SectionTitle title="交期" />
      <Card style={{ gap: s.sm }}>
        <View style={styles.rowWrap}>
          <Badge tone={dlMeta.tone} label={dlMeta.label} />
          {dlLate > 0 ? <Badge tone="danger" label={`超期 ${dlLate} 天`} /> : null}
        </View>
        <View style={styles.kv}>
          <Text style={styles.kvLabel}>选图截止</Text>
          <Text style={styles.kvValue}>{fmtMd(order.selectDeadline)}</Text>
        </View>
        <View style={styles.kv}>
          <Text style={styles.kvLabel}>交付截止</Text>
          <Text style={styles.kvValue}>{fmtMd(order.deliverDeadline)}</Text>
        </View>
        {order.acceptedAt ? <Text style={styles.sub}>客户已于 {fmtWhen(order.acceptedAt)} 确认接受</Text> : null}
        {order.promisedAt && !order.acceptedAt ? (
          <Text style={styles.sub}>已于 {fmtWhen(order.promisedAt)} 承诺，等客户确认</Text>
        ) : null}
        {order.promiseChangeAt ? (
          <Text style={styles.dlChange}>客户申请改期（{fmtWhen(order.promiseChangeAt)}），请尽快联系确认新日期。</Text>
        ) : null}
        <View style={styles.rowWrap}>
          <Button
            title={order.promisedAt ? '重新确认交期' : '确认交期'}
            variant="primary"
            loading={busy === 'promise'}
            disabled={order.status === 'cancelled'}
            onPress={() => void confirmPromise()}
          />
          <Button title="改期" disabled={order.status === 'cancelled'} onPress={openPromise} />
        </View>
      </Card>

      {showTimer ? (
        <>
          <SectionTitle title="拍摄计时" />
          <ShootTimerCard
            order={order}
            markShotAt={markShotAt}
            onChanged={() => {
              invalidate('orders')
              invalidate('order:')
              void q.reload()
            }}
          />
        </>
      ) : null}

      <SectionTitle title="客户与联系" />
      <Card style={styles.kvCard}>
        <KV label="客户昵称" value={full.customer?.nickname ?? '—'} />
        <KV label="客户手机" value={full.customer?.phone ?? '—'} />
        <KV label="联系人" value={order.contactName} />
        <KV label="联系电话" value={order.contactPhone} />
        {order.contactWechat ? <KV label="微信" value={order.contactWechat} /> : null}
        {order.note ? <KV label="备注" value={order.note} /> : null}
      </Card>

      <SectionTitle title="拍摄信息" />
      <Card style={styles.kvCard}>
        <KV label="拍摄日期" value={dateLabel(order.scheduledDate)} />
        <KV label="时段" value={`${hhmm(order.slotStart)} - ${hhmm(order.slotEnd)}`} />
        <KV label="套系" value={order.packageName} />
        <KV label="类型" value={`${SERVICE[order.serviceType] ?? order.serviceType} · 摄影师 ${PHOTOGRAPHER[order.photographer] ?? order.photographer}`} />
        <KV label="地点" value={placeLine(order)} />
        <KV label="人数" value={`${order.guestCount} 人`} />
      </Card>

      <SectionTitle title="金额" />
      <Card style={styles.kvCard}>
        <KV label="套餐价" value={yuan(order.packagePrice)} />
        {order.discountAmount ? <KV label="优惠" value={`-${yuan(order.discountAmount)}`} /> : null}
        <KV label="应付总额" value={yuan(order.totalAmount)} />
        <KV label="定金" value={yuan(order.depositAmount)} />
        <KV label="已收" value={yuan(order.paidAmount)} />
        <KV label={toCollect > 0 ? '待收尾款' : '结清'} value={yuan(Math.max(0, toCollect))} strong={toCollect > 0} />
      </Card>

      <SectionTitle title="推进订单" />
      <OrderActions
        order={order}
        hide={['start_shoot']}
        onDone={() => {
          invalidate('orders')
          invalidate('order:')
          void q.reload()
        }}
      />

      <SectionTitle
        title="设备核对"
        action={
          <View style={{ flexDirection: 'row', gap: s.sm }}>
            <Button title="编辑清单" size="md" onPress={() => setEquipOpen(true)} />
            {full.equipment.length ? (
              <Button
                title={busy === 'equip' ? '保存中…' : '保存核对'}
                size="md"
                variant="primary"
                loading={busy === 'equip'}
                onPress={saveEquipment}
              />
            ) : null}
          </View>
        }
      />
      {full.equipment.length === 0 ? (
        <Inset>
          <Text style={styles.sub}>
            这个订单还没有计划设备。点右上角「编辑清单」，从设备库多选当天要携带的设备，也可以手写清单外设备。
          </Text>
        </Inset>
      ) : (
        <Card style={{ gap: s.sm }}>
          {full.equipment.map((e) => {
            const state = draft[e.id] ?? e.check_state
            const bad = state === 'missing'
            return (
              <Pressable
                key={e.id}
                onPress={() => {
                  const idx = CHECK_STATES.indexOf(state)
                  const next = CHECK_STATES[(idx + 1) % CHECK_STATES.length]
                  setDraft((prev) => ({ ...prev, [e.id]: next }))
                }}
                style={styles.equipRow}
              >
                <View style={{ flex: 1 }}>
                  <View style={styles.nameRow}>
                    <Text style={styles.equipName}>{e.name}</Text>
                    <Text style={styles.qtyBadge}>×{e.qty ?? 1}</Text>
                  </View>
                  <Text style={styles.sub}>
                    {ROLE[e.role] ?? e.role}
                    {e.category ? ` · ${e.category}` : ''}
                    {e.brand ? ` · ${e.brand}` : ''}
                  </Text>
                </View>
                <Badge tone={bad ? 'danger' : state === 'none' ? 'muted' : 'success'} label={CHECK_LABEL[state]} />
              </Pressable>
            )
          })}
          <Hint>点一行循环切换：未勾选 → 已装包 → 已到场 → 缺失；同型号多件只占一条，勾选按「件」核对。</Hint>
        </Card>
      )}

      <Sheet
        open={promiseOpen}
        title="改交期"
        onClose={() => setPromiseOpen(false)}
        footer={
          <View style={{ flexDirection: 'row', gap: s.md }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Button title="取消" onPress={() => setPromiseOpen(false)} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Button
                title={busy === 'promise' ? '保存中…' : '保存交期'}
                variant="primary"
                loading={busy === 'promise'}
                onPress={() => void savePromise(pSelect, pDeliver)}
              />
            </View>
          </View>
        }
      >
        <Hint>改日期会清掉客户之前的确认，需要客户在小程序里重新确认。店长和摄影师都能改。</Hint>
        <Field label="选图截止" value={pSelect} onChange={setPSelect} placeholder="2026-12-15" hint="格式 YYYY-MM-DD" />
        <Field label="交付截止" value={pDeliver} onChange={setPDeliver} placeholder="2026-12-20" hint="不能早于选图截止" />
      </Sheet>

      <EquipPlanSheet
        open={equipOpen}
        full={full}
        orderId={order.id}
        onClose={() => setEquipOpen(false)}
        onSaved={() => {
          invalidate('order:')
          void q.reload()
        }}
      />

      <SectionTitle title={`交付文件（${full.files.length}）`} />
      <Card style={{ gap: s.sm }}>
        <View style={styles.rowWrap}>
          <Button title="上传成片" icon="upload" size="md" loading={busy === 'files'} onPress={() => pickFiles('final')} />
          <Button title="上传试修图" icon="photos" size="md" onPress={() => pickFiles('retouch')} />
          <Button title="上传原片" icon="hard-drive" size="md" onPress={() => pickFiles('raw')} />
        </View>
        {order.downloadUrl ? (
          <Inset>
            <Text style={styles.sub}>交付链接（客户可见）</Text>
            <Text style={styles.link} numberOfLines={2}>
              {order.downloadUrl}
            </Text>
          </Inset>
        ) : null}
        {full.files.length === 0 ? (
          <Text style={styles.sub}>还没有文件。上传成片后即可完单。</Text>
        ) : (
          full.files.map((f) => (
            <View key={f.id} style={styles.fileRow}>
              <Icon name="link" size={16} color={c.muted} />
              <View style={{ flex: 1 }}>
                <Text style={styles.fileName} numberOfLines={1}>
                  {f.name}
                </Text>
                <Text style={styles.sub}>
                  {FILE_KIND[f.kind] ?? f.kind} · {f.created_at.slice(0, 16).replace('T', ' ')}
                </Text>
              </View>
              <Pressable onPress={() => confirmRemove(f)} hitSlop={8}>
                <Icon name="trash" size={16} color={c.danger} />
              </Pressable>
            </View>
          ))
        )}
        <Button
          title="完单并交付"
          icon="check-circle"
          variant="primary"
          block
          size="lg"
          disabled={order.status === 'delivered'}
          onPress={finalize}
        />
        <Hint>完单要求至少一个成片文件或已填交付链接，否则后端会拒绝（NO_DELIVERY_FILE）。</Hint>
      </Card>

      <SectionTitle title={`沟通记录（${full.messages.length}）`} />
      <Card style={{ gap: s.sm }}>
        {full.messages.length === 0 ? (
          <Text style={styles.sub}>还没有沟通记录。</Text>
        ) : (
          full.messages.map((m) => (
            <View key={m.id} style={[styles.msg, m.sender === 'studio' ? styles.msgStudio : styles.msgCustomer]}>
              <Text style={styles.msgMeta}>
                {m.sender === 'studio' ? '商家' : '客户'} · {m.created_at.slice(5, 16).replace('T', ' ')}
              </Text>
              <Text style={styles.msgBody}>{m.body}</Text>
            </View>
          ))
        )}
        <Field label="发一条消息" value={msg} onChange={setMsg} placeholder="例如：原片已拷好，今晚发试修图" multiline />
        <Button
          title="发送"
          icon="message"
          variant="primary"
          block
          loading={busy === 'msg'}
          disabled={!msg.trim()}
          onPress={sendMessage}
        />
        <Hint>消息未读数后端暂未提供，这里只展示全部对话。</Hint>
      </Card>

      {full.plans.length ? (
        <>
          <SectionTitle title="拍摄方案" />
          <Card style={{ gap: s.xs }}>
            {full.plans.map((p) => (
              <View key={p.id} style={styles.fileRow}>
                <Icon name="package" size={16} color={c.muted} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.fileName}>
                    {p.kind === 'client_brief' ? '客户需求' : '工作室方案'}
                  </Text>
                  <Text style={styles.sub}>
                    {p.status}
                    {p.sent_at ? ` · 已发送 ${p.sent_at.slice(0, 10)}` : ''}
                  </Text>
                </View>
              </View>
            ))}
          </Card>
        </>
      ) : null}

      <SectionTitle title="操作日志" />
      <Card style={{ gap: 6 }}>
        {full.logs.slice(-12).map((l) => (
          <Text key={l.id} style={styles.sub}>
            {l.created_at.slice(0, 16).replace('T', ' ')} · {l.action}
          </Text>
        ))}
      </Card>

      <View style={{ height: s.xl }} />
    </Screen>
  )
}

/** 拍摄已结束的阶段：从「拍摄完成（mark_shot）」开始，时长应收口成最终值 */
const PHOTO_DONE = new Set(['copying', 'copied', 'selecting', 'retouch_review', 'pending_balance', 'delivered'])

/**
 * 「拍摄计时」卡（2026-12-06 从工作台挪到订单详情）：
 * - 未打卡（startedAt 为空）：显示「未到场」+ 打卡按钮（action=start_shoot，后端写 started_at）
 * - 已打卡、没结束：每秒刷新「已拍摄 01:12:34」，按钮变「结束拍摄」（action=end_shoot）
 * - 已结束（shootEndedAt 有值）：停表，显示「拍摄 48 分钟」+ 小字「不含路程」；
 *   分钟数优先用后端 shootMinutes（结束那一刻按净时长收口），老数据才用起止时间差算
 * - 拷卡完成（copying/copied…）后还没 end_shoot 的老订单：仍按 startedAt → copiedAt 收口显示最终时长
 *
 * 为什么要有「结束拍摄」：摄影师从到场到收工中间可能有换场地、吃饭、开车的路程时间，
 * 那些不该算进拍摄时长。拷卡（mark_shot）往往在回工作室之后才点，所以不能等拷卡才停表。
 * 计时对摄影师和店长都显示，不做角色判断；工作台那侧不再展示计时，避免两处不一致。
 */
function ShootTimerCard({
  order,
  markShotAt,
  onChanged,
}: {
  order: Order
  markShotAt?: string
  onChanged: () => void
}) {
  const [now, setNow] = useState(() => Date.now())
  const [busy, setBusy] = useState(false)

  const startedIso = order.startedAt
  const startedMs = startedIso ? Date.parse(startedIso) : NaN
  const started = Number.isFinite(startedMs)

  // 结束拍摄：后端写 shoot_ended_at（+ shoot_minutes），此后不再计时
  const endedIso = order.shootEndedAt
  const endedMs = endedIso ? Date.parse(endedIso) : NaN
  const ended = Number.isFinite(endedMs)

  // 拍完之后的所有阶段时长都应固定，不再每秒跳动：
  // 拷卡中就有 mark_shot 时间（后端 mark_shot 不写时间戳，只能取日志），拷卡完成后后端写 copied_at。
  const finished = PHOTO_DONE.has(order.status)
  const stopped = ended || finished
  const endIso = endedIso ?? order.copiedAt ?? (finished ? markShotAt : undefined)
  const endMs = endIso ? Date.parse(endIso) : NaN
  const endValid = Number.isFinite(endMs) && endMs >= startedMs

  useEffect(() => {
    if (!started || stopped) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [started, stopped])

  async function checkIn() {
    setBusy(true)
    try {
      await api.orderAction(order.id, 'start_shoot')
      onChanged()
    } catch (e) {
      Alert.alert('打卡没成功', e instanceof Error ? e.message : '请重试')
    } finally {
      setBusy(false)
    }
  }

  function confirmCheckIn() {
    Alert.alert(ACTION.start_shoot.label, ACTION.start_shoot.confirm, [
      { text: '再想想', style: 'cancel' },
      { text: '确定到场', onPress: () => void checkIn() },
    ])
  }

  /** 结束拍摄：三种失败各有各的说法，别一律「请重试」 */
  async function endShoot() {
    setBusy(true)
    try {
      await api.orderAction(order.id, 'end_shoot')
      onChanged()
    } catch (e) {
      if (e instanceof ApiError) {
        if (e.status === 409 && e.code === 'NOT_STARTED') {
          Alert.alert('还没开始拍摄', '这次拍摄还没打卡。先点「我已到场，开始计时」，再来结束拍摄。')
          return
        }
        if (e.status === 409 && e.code === 'ALREADY_ENDED') {
          Alert.alert('已经结束过了', '这次拍摄已经收口，刷新一下就能看到最终时长。')
          return
        }
        // 后端还没上线这个动作时：未知 action 是 ZodError → 400 BAD_REQUEST；
        // 整个路由不认识就是 404。两种都只提示、不崩，先按 iOS 老流程推进。
        const unknownAction =
          e.status === 404 || (e.status === 400 && (e.code === 'BAD_REQUEST' || /action/i.test(e.message)))
        if (unknownAction) {
          Alert.alert(
            '后端待更新',
            '后端还没上线「结束拍摄」这个动作，先按 iOS 流程推进：点下面的「拍摄完成」进入拷贝，时长会按拷卡时间收口。',
          )
          return
        }
      }
      Alert.alert('结束拍摄失败', apiErrorText(e, '请重试'))
    } finally {
      setBusy(false)
    }
  }

  function confirmEndShoot() {
    Alert.alert(ACTION.end_shoot.label, ACTION.end_shoot.confirm, [
      { text: '再拍一会', style: 'cancel' },
      { text: '结束拍摄', onPress: () => void endShoot() },
    ])
  }

  const elapsed = started ? Math.max(0, (stopped && endValid ? endMs : now) - startedMs) : 0
  // 结束态的净拍摄分钟数：优先后端算好的值（扣除路程），没有就按起止时间取整
  const netMinutes = ended
    ? typeof order.shootMinutes === 'number'
      ? order.shootMinutes
      : endValid
        ? Math.max(0, Math.round((endMs - startedMs) / 60000))
        : 0
    : 0
  const tone = stopped ? 'success' : started ? 'primary' : 'warning'

  return (
    <Card style={styles.timerCard}>
      <View style={styles.timerTop}>
        <View style={{ flex: 1, gap: 2 }}>
          {ended ? (
            <Text style={styles.timerValue}>拍摄 {netMinutes} 分钟</Text>
          ) : started ? (
            <Text style={styles.timerValue}>
              {finished && endValid ? '最终时长 ' : '已拍摄 '}
              {formatElapsed(elapsed)}
            </Text>
          ) : (
            <Text style={styles.timerIdle}>未到场</Text>
          )}
          <Text style={styles.sub}>
            {ended
              ? `不含路程${endValid ? ` · 到场 ${clockOf(startedIso ?? '')} · 结束 ${clockOf(endIso ?? '')}` : ''}`
              : started
                ? `到场 ${clockOf(startedIso ?? '')}${
                    endValid
                      ? ` · 结束 ${clockOf(endIso ?? '')}`
                      : finished
                        ? ' · 结束时间未记录'
                        : ''
                  }`
                : '到现场后点下面的按钮打卡，客户也能看到到场时间'}
          </Text>
        </View>
        <Badge tone={tone} label={stopped ? '已结束' : started ? '计时中' : '未到场'} />
      </View>
      {!started ? (
        <Button
          title={ACTION.start_shoot.label}
          icon="camera"
          variant="primary"
          size="lg"
          block
          loading={busy}
          onPress={confirmCheckIn}
        />
      ) : stopped ? null : (
        <Button
          title={ACTION.end_shoot.label}
          icon="check"
          variant="default"
          size="lg"
          block
          loading={busy}
          onPress={confirmEndShoot}
        />
      )}
    </Card>
  )
}

/** 毫秒 → 01:12:34（小时不封顶，跨过零点也读得懂） */
function formatElapsed(ms: number): string {
  const total = Math.floor(ms / 1000)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const sec = total % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
}

/** ISO 时间 → 本机时钟 HH:MM */
function clockOf(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '--:--'
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

/** 订单详情里的「编辑当天携带设备」：从内容库多选 + 自定义 + 角色，覆盖保存到 plan_equipment */
type EditItem = { key: string; equipmentId?: string; label: string; role: EquipRole; qty: number }

function EquipPlanSheet({
  open,
  full,
  orderId,
  onClose,
  onSaved,
}: {
  open: boolean
  full: OrderFull
  orderId: string
  onClose: () => void
  onSaved: () => void
}) {
  const [items, setItems] = useState<EditItem[]>([])
  const [lib, setLib] = useState<ContentEquipment[]>([])
  const [custom, setCustom] = useState('')
  const [role, setRole] = useState<EquipRole>('must')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    // 后端 plan_equipment.equipment_id 要求 26 字符（来自内容库真实设备 id）；
    // 设备库里的 eq-1 是短 id，重存时退回 customLabel（后端按名字建行），否则 400。
    setItems(
      full.equipment.map((e) => ({
        key: e.id,
        equipmentId: e.equipment_id && e.equipment_id.length === 26 ? e.equipment_id : undefined,
        label: e.name || e.custom_label || e.equipment_id || '未命名设备',
        role: e.role,
        qty: e.qty ?? 1,
      })),
    )
    setCustom('')
    setRole('must')
    setError(null)
    api
      .adminContent()
      .then((bundle) => setLib(bundle.equipment ?? []))
      .catch(() => setLib([]))
  }, [open, full.equipment])

  function addItem(label: string, equipmentId?: string) {
    const name = label.trim()
    if (!name) return
    if (items.some((it) => it.label === name)) {
      setError(`「${name}」已经在清单里了`)
      return
    }
    setError(null)
    setItems((prev) => [...prev, { key: `add-${name}-${prev.length}`, equipmentId, label: name, role, qty: 1 }])
    setCustom('')
  }

  function cycleRole(key: string) {
    setItems((prev) =>
      prev.map((it) =>
        it.key === key
          ? { ...it, role: it.role === 'must' ? 'optional' : it.role === 'optional' ? 'spare' : 'must' }
          : it,
      ),
    )
  }

  /** 同一型号可能带多件：步进器只改件数，最小 1（减到 1 就禁用），删除用右侧叉号 */
  function changeQty(key: string, delta: number) {
    setItems((prev) =>
      prev.map((it) => (it.key === key ? { ...it, qty: Math.min(99, Math.max(1, it.qty + delta)) } : it)),
    )
  }

  async function save() {
    if (items.length === 0) {
      setError('至少保留一件设备（后端要求 items 至少 1 条）')
      return
    }
    setBusy(true)
    setError(null)
    try {
      let planId = full.plans.find((p) => p.kind === 'studio_plan')?.id
      if (!planId) planId = (await api.setOrderPlan(orderId)).id
      await api.setPlanEquipment(
        orderId,
        planId,
        items.map((it) => ({
          ...(it.equipmentId ? { equipmentId: it.equipmentId } : { customLabel: it.label }),
          role: it.role,
          qty: it.qty,
        })),
      )
      invalidate('order:')
      onSaved()
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败，请重试')
    } finally {
      setBusy(false)
    }
  }

  const available = lib.filter((eq) => !items.some((it) => it.label === eq.name))

  return (
    <Sheet
      open={open}
      title="编辑当天携带设备"
      onClose={onClose}
      footer={
        <View style={{ flexDirection: 'row', gap: s.md }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Button title="取消" onPress={onClose} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Button
              title={busy ? '保存中…' : '保存清单'}
              variant="primary"
              loading={busy}
              onPress={() => void save()}
            />
          </View>
        </View>
      }
    >
      <Hint>从设备库多选，或手写清单外设备；保存后回到「设备核对」逐项打勾，桌面端会同步看到。</Hint>

      <Text style={styles.sheetLabel}>当前清单（{items.length}）</Text>
      {items.length === 0 ? (
        <Inset>
          <Text style={styles.sub}>清单为空，先在下面添加。</Text>
        </Inset>
      ) : (
        items.map((it) => (
          <View key={it.key} style={styles.planRow}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <View style={styles.nameRow}>
                <Text style={styles.equipName} numberOfLines={1}>
                  {it.label}
                </Text>
                <Text style={styles.qtyBadge}>×{it.qty}</Text>
              </View>
              <Text style={styles.sub}>{it.equipmentId ? '内容库设备' : '自定义设备'}</Text>
            </View>
            <View style={styles.qtyStepper}>
              <Pressable
                hitSlop={6}
                disabled={it.qty <= 1}
                onPress={() => changeQty(it.key, -1)}
                style={[styles.qtyBtn, it.qty <= 1 && styles.qtyBtnOff]}
              >
                <Text style={[styles.qtyBtnText, it.qty <= 1 && styles.qtyBtnTextOff]}>−</Text>
              </Pressable>
              <Text style={styles.qtyNum}>{it.qty}</Text>
              <Pressable
                hitSlop={6}
                disabled={it.qty >= 99}
                onPress={() => changeQty(it.key, 1)}
                style={[styles.qtyBtn, it.qty >= 99 && styles.qtyBtnOff]}
              >
                <Text style={[styles.qtyBtnText, it.qty >= 99 && styles.qtyBtnTextOff]}>＋</Text>
              </Pressable>
            </View>
            <Pressable hitSlop={6} onPress={() => cycleRole(it.key)}>
              <Text style={styles.roleChip}>{ROLE[it.role]}</Text>
            </Pressable>
            <Pressable hitSlop={8} onPress={() => setItems((prev) => prev.filter((x) => x.key !== it.key))}>
              <Icon name="close" size={16} color={c.danger} />
            </Pressable>
          </View>
        ))
      )}

      <Text style={styles.sheetLabel}>从设备库添加</Text>
      {available.length === 0 ? (
        <Text style={styles.sub}>
          {lib.length ? '设备库里的设备都已加入清单。' : '设备库为空或加载失败，可在下面手动填写。'}
        </Text>
      ) : (
        available.map((eq) => (
          <Pressable
            key={eq.id}
            onPress={() => addItem(eq.name, eq.id.length === 26 ? eq.id : undefined)}
            style={styles.libRow}
          >
            <Icon name="plus" size={16} color={c.primary} />
            <View style={{ flex: 1 }}>
              <Text style={styles.equipName}>{eq.name}</Text>
              <Text style={styles.sub}>{[eq.brand, eq.category].filter(Boolean).join(' · ') || '设备库'}</Text>
            </View>
            <Text style={styles.addText}>添加</Text>
          </Pressable>
        ))
      )}

      <Text style={styles.sheetLabel}>自定义设备</Text>
      <Field label="设备名称" value={custom} onChange={setCustom} placeholder="例如：反光板 / 客户的胶卷机" />
      <View style={styles.rowWrap}>
        {(['must', 'optional', 'spare'] as const).map((r) => (
          <Pressable key={r} onPress={() => setRole(r)} style={[styles.roleBtn, role === r && styles.roleBtnOn]}>
            <Text style={[styles.roleBtnText, role === r && { color: c.white }]}>{ROLE[r]}</Text>
          </Pressable>
        ))}
        <Button title="加入清单" size="md" disabled={!custom.trim()} onPress={() => addItem(custom)} />
      </View>

      {error ? <Text style={styles.errorText}>{error}</Text> : null}
    </Sheet>
  )
}

const ORDER_STAGE_HINT: Record<string, string> = {
  pending_deposit: '等待客户付定金。可点上方按钮确认线下收款。',
  waiting_shoot: '等待拍摄。拍完后点「拍摄完成」，订单进入拷贝阶段。',
  copying: '正在拷贝原片。填好拷贝目录后标记完成。',
  copied: '原片已归档，可开放客户选图。',
  selecting: '客户选图中。选完关闭选图并上传试修图。',
  retouch_review: '试修审核中。确认后收取尾款。',
  pending_balance: '等待收尾款。',
  delivered: '订单已交付完成。',
  cancelled: '订单已取消，档期与优惠券已释放。',
}

function KV({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={styles.kv}>
      <Text style={styles.kvLabel}>{label}</Text>
      <Text style={[styles.kvValue, strong && { color: c.danger, fontWeight: '700' }]}>{value}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: s.sm },
  back: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.card,
  },
  title: { fontSize: 18, fontWeight: '700', color: c.ink },
  sub: { fontSize: 12, color: c.muted, lineHeight: 18 },
  timerCard: { gap: s.md },
  dlChange: { fontSize: 12, color: c.warning, fontWeight: '600', lineHeight: 18 },
  timerTop: { flexDirection: 'row', alignItems: 'flex-start', gap: s.sm },
  timerValue: { fontSize: 26, fontWeight: '800', color: c.ink, fontVariant: ['tabular-nums'] },
  timerIdle: { fontSize: 22, fontWeight: '700', color: c.muted },
  kvCard: { gap: 6 },
  kv: { flexDirection: 'row', justifyContent: 'space-between', gap: s.md },
  kvLabel: { fontSize: 12, color: c.muted },
  kvValue: { fontSize: 13, color: c.ink, flexShrink: 1, textAlign: 'right' },
  equipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s.sm,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: c.border,
  },
  equipName: { fontSize: 13, color: c.ink, fontWeight: '600', flexShrink: 1 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  qtyBadge: { fontSize: 11, color: c.muted, fontWeight: '700' },
  qtyStepper: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  qtyBtn: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: c.border,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.card,
  },
  qtyBtnOff: { opacity: 0.35 },
  qtyBtnText: { fontSize: 15, lineHeight: 17, color: c.ink, fontWeight: '700' },
  qtyBtnTextOff: { color: c.muted },
  qtyNum: { minWidth: 22, textAlign: 'center', fontSize: 13, fontWeight: '700', color: c.ink },
  rowWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: s.sm },
  fileRow: { flexDirection: 'row', alignItems: 'center', gap: s.sm, paddingVertical: 4 },
  fileName: { fontSize: 13, color: c.ink },
  link: { fontSize: 12, color: c.secondary, lineHeight: 18 },
  msg: { borderRadius: r.md, padding: s.sm, gap: 2 },
  msgStudio: { backgroundColor: c.cardDeep, alignSelf: 'flex-end', maxWidth: '88%' },
  msgCustomer: { backgroundColor: c.bg, alignSelf: 'flex-start', maxWidth: '88%' },
  msgMeta: { fontSize: 10, color: c.muted },
  msgBody: { fontSize: 13, color: c.ink, lineHeight: 19 },
  sheetLabel: { fontSize: 13, fontWeight: '700', color: c.ink },
  planRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s.sm,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: c.border,
  },
  libRow: { flexDirection: 'row', alignItems: 'center', gap: s.sm, paddingVertical: 6 },
  roleChip: {
    fontSize: 11,
    color: c.primary,
    fontWeight: '700',
    borderWidth: 1,
    borderColor: c.primary,
    borderRadius: r.pill,
    paddingHorizontal: 8,
    paddingVertical: 2,
    overflow: 'hidden',
  },
  addText: { fontSize: 12, color: c.primary, fontWeight: '600' },
  roleBtn: {
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: r.pill,
    paddingHorizontal: s.md,
    paddingVertical: 6,
    backgroundColor: c.card,
  },
  roleBtnOn: { backgroundColor: c.primary, borderColor: c.primary },
  roleBtnText: { fontSize: 12, color: c.ink2, fontWeight: '600' },
  errorText: { fontSize: 12, color: c.danger },
})
