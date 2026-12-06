import * as ImagePicker from 'expo-image-picker'
import { Image as ExpoImage } from 'expo-image'
import { useEffect, useState } from 'react'
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native'
import { useRouter } from 'expo-router'
import { api } from '@/api'
import type { AdminCoupon, ComicCon, ContentPackage, ContentPhoto } from '@/api/types'
import { PhotoEditSheet } from '@/components/biz/PhotoEditSheet'
import { useAuth } from '@/auth/AuthProvider'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card, Inset } from '@/components/ui/Card'
import { Field } from '@/components/ui/Field'
import { Icon } from '@/components/ui/Icon'
import { PageHeader, SectionTitle, Hint, Kpi } from '@/components/ui/Section'
import { Segmented } from '@/components/ui/Segmented'
import { Sheet } from '@/components/ui/Sheet'
import { Empty, Loading } from '@/components/ui/States'
import { Screen } from '@/components/ui/Screen'
import { invalidate, useMutation, useQuery } from '@/hooks/useQuery'
import { yuan, yuanPlain } from '@/lib/format'
import { c, r, s } from '@/theme/tokens'
import { useAccent } from '@/theme/ThemeProvider'

type Tab = 'coupons' | 'samples' | 'comic' | 'prices'

// TODO(backend): 券的「已领取/已核销」已有真实计数（claimed/used/codes），无需额外接口；
// 上传宣传图/客片依赖 POST /api/upload（已存在）。

export default function MarketingScreen() {
  const { user } = useAuth()
  const a = useAccent()
  const router = useRouter()
  const isAdmin = user?.role === 'admin'
  // 摄影师没有 coupon:write：默认落到「例图精选」，保证摄影师也能进客片精选
  const [tab, setTab] = useState<Tab>(() => (user?.role === 'admin' ? 'coupons' : 'samples'))

  const couponsQ = useQuery('admin:coupons', () => api.adminCoupons(), { enabled: isAdmin })
  const contentQ = useQuery('admin:content', () => api.adminContent())
  const content = contentQ.data

  const tabOptions: Array<{ value: Tab; label: string }> = [
    ...(isAdmin
      ? [{ value: 'coupons' as Tab, label: `优惠券${couponsQ.data ? ` ${couponsQ.data.length}` : ''}` }]
      : []),
    { value: 'samples' as Tab, label: `例图精选${content ? ` ${content.photos.length}` : ''}` },
    { value: 'comic' as Tab, label: `漫展计划${content ? ` ${content.comicCons.length}` : ''}` },
    { value: 'prices' as Tab, label: '套餐价格' },
  ]

  return (
    <Screen onRefresh={() => Promise.all([couponsQ.reload(), contentQ.reload()])} refreshing={couponsQ.loading}>
      <PageHeader icon="megaphone" title="营销管理" subtitle="优惠券 · 例图精选 · 漫展宣发" />
      <Segmented
        scroll
        value={tab}
        onChange={setTab}
        options={tabOptions}
      />

      {couponsQ.loading && !couponsQ.data ? <Loading /> : null}
      {contentQ.loading && !content ? <Loading /> : null}

      {tab === 'coupons' ? (
        <CouponsTab
          coupons={couponsQ.data ?? []}
          onChanged={() => {
            invalidate('admin:coupons')
            couponsQ.reload()
          }}
          onCreate={() => router.push('/(app)/coupons/create')}
        />
      ) : null}

      {tab === 'samples' ? (
        <SamplesTab
          photos={content?.photos ?? []}
          isAdmin={isAdmin}
          onUpload={() => router.push('/(app)/samples/upload')}
          onChanged={() => {
            invalidate('admin:content')
            contentQ.reload()
          }}
        />
      ) : null}

      {tab === 'comic' ? (
        <ComicTab
          items={content?.comicCons ?? []}
          canManage={isAdmin}
          onChanged={() => {
            invalidate('admin:content')
            contentQ.reload()
          }}
        />
      ) : null}

      {tab === 'prices' ? (
        <PricesTab
          packages={content?.packages ?? []}
          onChanged={() => {
            invalidate('admin:content')
            contentQ.reload()
          }}
        />
      ) : null}

      <Hint>营销数据与桌面端共用一套内容库，改动会同步到小程序展示。</Hint>
    </Screen>
  )
}

/* ---------------- 优惠券 ---------------- */

function CouponsTab({
  coupons,
  onChanged,
  onCreate,
}: {
  coupons: AdminCoupon[]
  onChanged: () => void
  onCreate: () => void
}) {
  const [codesFor, setCodesFor] = useState<AdminCoupon | null>(null)
  const [grantFor, setGrantFor] = useState<AdminCoupon | null>(null)
  const [redeemFor, setRedeemFor] = useState<AdminCoupon | null>(null)

  const toggle = useMutation(
    (cp: AdminCoupon) => api.updateCoupon(cp.id, { active: !cp.active }),
    { invalidates: 'admin:coupons', onSuccess: onChanged, onError: (m) => Alert.alert('操作没成功', m) },
  )
  const remove = useMutation((cp: AdminCoupon) => api.deleteCoupon(cp.id), {
    invalidates: 'admin:coupons',
    onSuccess: onChanged,
    onError: (m) => Alert.alert('删除失败', m),
  })

  const totalClaimed = coupons.reduce((n, cp) => n + cp.claimed, 0)
  const totalUsed = coupons.reduce((n, cp) => n + cp.used, 0)

  return (
    <View style={{ gap: s.md }}>
      <View style={{ flexDirection: 'row', gap: s.sm }}>
        <Kpi label="券种" value={`${coupons.length}`} />
        <Kpi label="已领取" value={`${totalClaimed}`} />
        <Kpi label="已核销" value={`${totalUsed}`} tone={c.success} />
      </View>
      <Button title="新增优惠券" icon="plus" variant="primary" block onPress={onCreate} />

      {coupons.length === 0 ? (
        <Empty title="还没有优惠券" description="新建一张券，客户在小程序就能领取使用" actionTitle="新建优惠券" onAction={onCreate} />
      ) : (
        coupons.map((cp) => (
          <Card key={cp.id} style={{ gap: s.sm }}>
            <View style={styles.rowBetween}>
              <Text style={styles.cardTitle}>{cp.name}</Text>
              <Badge
                tone={!cp.active ? 'muted' : cp.type === 'amount' ? 'primary' : 'secondary'}
                label={cp.type === 'amount' ? `立减 ${yuan(cp.value)}` : `${cp.value}% 折扣`}
              />
            </View>
            <Text style={styles.cardSub}>
              有效期 {cp.validFrom} ~ {cp.validTo} · 适用{' '}
              {cp.targetType === 'all' ? '全部套系' : cp.targetType === 'zhengpian' ? '正片' : '场照'}
            </Text>
            <Inset>
              <View style={styles.rowBetween}>
                <Text style={styles.mono}>{cp.codeOnly ? `专享码 ${cp.code ?? ''}` : '通用券 · 无需券码'}</Text>
                <Text style={styles.cardSub}>
                  库存 {cp.stock} · 已领 {cp.claimed} · 已用 {cp.used}
                </Text>
              </View>
            </Inset>
            <View style={styles.rowWrap}>
              <Button
                title={cp.active ? '停用' : '启用'}
                size="md"
                onPress={() =>
                  Alert.alert(cp.active ? '停用这张券？' : '启用这张券？', '改完立即生效', [
                    { text: '取消', style: 'cancel' },
                    { text: '确定', onPress: () => void toggle.run(cp) },
                  ])
                }
              />
              <Button title="生成券码" size="md" onPress={() => setCodesFor(cp)} />
              <Button title="发放给客户" size="md" onPress={() => setGrantFor(cp)} />
              <Button title="核销券码" size="md" onPress={() => setRedeemFor(cp)} />
              <Button
                title="删除"
                variant="danger"
                size="md"
                disabled={cp.claimed > 0}
                onPress={() =>
                  Alert.alert('删除这张券？', cp.claimed > 0 ? '已有客户领取，删不掉' : '删除后不可恢复', [
                    { text: '取消', style: 'cancel' },
                    { text: '删除', style: 'destructive', onPress: () => void remove.run(cp) },
                  ])
                }
              />
            </View>
          </Card>
        ))
      )}

      <CodesSheet cp={codesFor} onClose={() => setCodesFor(null)} onDone={onChanged} />
      <GrantSheet cp={grantFor} onClose={() => setGrantFor(null)} onDone={onChanged} />
      <RedeemSheet cp={redeemFor} onClose={() => setRedeemFor(null)} onDone={onChanged} />
    </View>
  )
}

function CodesSheet({ cp, onClose, onDone }: { cp: AdminCoupon | null; onClose: () => void; onDone: () => void }) {
  const [count, setCount] = useState('10')
  const [generated, setGenerated] = useState<string[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit() {
    if (!cp) return
    const n = Number(count)
    if (!Number.isInteger(n) || n < 1 || n > 500) {
      setError('生成数量需在 1 ~ 500 之间')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const res = await api.createCouponCodes(cp.id, { count: n })
      setGenerated(res.codes)
      onDone()
    } catch (e) {
      setError(e instanceof Error ? e.message : '生成失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      open={!!cp}
      title={`生成券码${cp ? ` · ${cp.name}` : ''}`}
      onClose={onClose}
      footer={
        <Button title={busy ? '生成中…' : '生成券码'} variant="primary" size="lg" block loading={busy} onPress={submit} />
      }
    >
      <Field label="生成数量" value={count} onChange={setCount} keyboardType="number-pad" hint="1 ~ 500，前缀默认 QZP" />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {generated ? (
        <View style={{ gap: 4 }}>
          <Text style={styles.cardSub}>已生成 {generated.length} 个券码：</Text>
          <Text style={styles.mono}>{generated.slice(0, 60).join('  ')}</Text>
        </View>
      ) : null}
    </Sheet>
  )
}

function GrantSheet({ cp, onClose, onDone }: { cp: AdminCoupon | null; onClose: () => void; onDone: () => void }) {
  const [phone, setPhone] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit() {
    if (!cp) return
    if (!/^1\d{10}$/.test(phone.trim())) {
      setError('请填写 11 位手机号')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await api.grantCoupon(cp.id, phone.trim())
      onDone()
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : '发放失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      open={!!cp}
      title={`发放优惠券${cp ? ` · ${cp.name}` : ''}`}
      onClose={onClose}
      footer={<Button title="确认发放" variant="primary" size="lg" block loading={busy} onPress={submit} />}
    >
      <Field label="客户手机号" value={phone} onChange={setPhone} keyboardType="phone-pad" maxLength={11} hint="直接发到该客户的券包" />
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </Sheet>
  )
}

/** 核销：客户出示券码 → 输进来 → POST /api/coupons/redeem（与发行/生成码同在一张券下，不再分散到独立页） */
function RedeemSheet({ cp, onClose, onDone }: { cp: AdminCoupon | null; onClose: () => void; onDone: () => void }) {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [okCode, setOkCode] = useState<string | null>(null)

  useEffect(() => {
    setCode('')
    setError(null)
    setOkCode(null)
  }, [cp])

  async function submit() {
    const normalized = code.trim().toUpperCase()
    if (normalized.length < 4) {
      setError('请输入客户出示的券码（至少 4 位）')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await api.redeemCoupon(normalized)
      setOkCode(normalized)
      onDone()
    } catch (e) {
      setError(e instanceof Error ? e.message : '核销失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      open={!!cp}
      title={`核销券码${cp ? ` · ${cp.name}` : ''}`}
      onClose={onClose}
      footer={
        <Button
          title={okCode ? '再核销一张' : '确认核销'}
          variant="primary"
          size="lg"
          block
          loading={busy}
          onPress={() => (okCode ? setOkCode(null) : void submit())}
        />
      }
    >
      {okCode ? (
        <Inset>
          <Text style={styles.mono}>券码 {okCode} 核销成功</Text>
          <Text style={styles.cardSub}>已登记到当前账号；客户下单时会自动抵扣，已用数量随之更新。</Text>
        </Inset>
      ) : (
        <>
          <Field
            label="券码"
            value={code}
            onChange={setCode}
            placeholder="例如 QZP-XXXX-XXXX"
            hint="客户在小程序券包里出示的码，大小写不敏感"
          />
          {error ? <Text style={styles.error}>{error}</Text> : null}
        </>
      )}
    </Sheet>
  )
}

/* ---------------- 例图精选 ---------------- */

function SamplesTab({
  photos,
  isAdmin,
  onUpload,
  onChanged,
}: {
  photos: ContentPhoto[]
  isAdmin: boolean
  onUpload: () => void
  onChanged: () => void
}) {
  const [editing, setEditing] = useState<ContentPhoto | null>(null)

  return (
    <View style={{ gap: s.md }}>
      <Button title="上传客片" icon="upload" variant="primary" block onPress={onUpload} />
      {photos.length === 0 ? (
        <Empty title="还没有客片" description="上传后可在小程序首页展示，标为精选的会置顶" actionTitle="上传客片" onAction={onUpload} />
      ) : (
        <>
          <Hint>点缩略图即可改名称、分类（店长）、切换首页精选或删除。</Hint>
          <View style={styles.grid}>
            {photos.map((p) => (
              <View key={p.id} style={styles.cell}>
                <Pressable onPress={() => setEditing(p)} accessibilityRole="button" accessibilityLabel={`编辑客片 ${p.title || '未命名'}`}>
                  <View style={styles.cover}>
                    <ExpoImage source={{ uri: p.url }} style={{ width: '100%', height: '100%' }} contentFit="cover" />
                    {p.featured ? (
                      <View style={styles.featuredBadge}>
                        <Text style={styles.featuredText}>精选</Text>
                      </View>
                    ) : null}
                    <View style={styles.editChip}>
                      <Icon name="edit" size={11} color={c.white} />
                      <Text style={styles.editChipText}>编辑</Text>
                    </View>
                  </View>
                </Pressable>
                <Text numberOfLines={1} style={styles.cellTitle}>
                  {p.title || '未命名'}
                </Text>
                {p.category ? (
                  <Text numberOfLines={1} style={styles.cellCat}>
                    {p.category}
                  </Text>
                ) : null}
              </View>
            ))}
          </View>
        </>
      )}
      <PhotoEditSheet
        photo={editing}
        isAdmin={isAdmin}
        onClose={() => setEditing(null)}
        onDone={() => {
          setEditing(null)
          onChanged()
        }}
      />
    </View>
  )
}

/* ---------------- 漫展计划 ---------------- */

function ComicTab({ items, canManage, onChanged }: { items: ComicCon[]; canManage: boolean; onChanged: () => void }) {
  const [editing, setEditing] = useState<ComicCon | 'new' | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const remove = useMutation((cc: ComicCon) => api.deleteComicCon(cc.id), {
    invalidates: 'admin:content',
    onSuccess: onChanged,
    onError: (m) => Alert.alert('删除失败', m),
  })

  function needAdmin(): boolean {
    if (canManage) return false
    Alert.alert('仅店长可维护漫展', '当前账号是摄影师，能查看但不能新增/修改漫展信息')
    return true
  }

  async function pickImage(): Promise<string | null> {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync()
    if (!perm.granted) {
      Alert.alert('没有相册权限', '去系统设置里允许相册访问')
      return null
    }
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.85 })
    if (res.canceled || !res.assets[0]) return null
    return api.upload(res.assets[0].uri)
  }

  /** 卡片上直接换封面：选图 → POST /api/upload → PATCH comic-cons {coverUrl} */
  async function uploadCover(cc: ComicCon) {
    if (needAdmin()) return
    setBusyId(cc.id)
    try {
      const url = await pickImage()
      if (!url) return
      await api.updateComicCon(cc.id, { coverUrl: url })
      invalidate('admin:content')
      onChanged()
    } catch (e) {
      Alert.alert('上传封面失败', e instanceof Error ? e.message : '请重试')
    } finally {
      setBusyId(null)
    }
  }

  /**
   * 加一张宣传图（多图）：选图 → POST /api/upload → POST /api/admin/comic-cons/:id/media
   * 注意这条路径不带 `/content`，带 content 会 404。
   */
  async function addPoster(cc: ComicCon) {
    if (needAdmin()) return
    setBusyId(cc.id)
    try {
      const url = await pickImage()
      if (!url) return
      await api.addComicMedia(cc.id, { url, kind: 'poster' })
      invalidate('admin:content')
      onChanged()
    } catch (e) {
      Alert.alert('上传宣传图失败', e instanceof Error ? e.message : '请重试')
    } finally {
      setBusyId(null)
    }
  }

  async function removeMedia(cc: ComicCon, mediaId: string) {
    if (needAdmin()) return
    setBusyId(cc.id)
    try {
      await api.deleteComicMedia(cc.id, mediaId)
      invalidate('admin:content')
      onChanged()
    } catch (e) {
      Alert.alert('删除宣传图失败', e instanceof Error ? e.message : '请重试')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <View style={{ gap: s.md }}>
      <View style={styles.rowBetween}>
        <Text style={styles.sectionLabel}>共 {items.length} 场漫展</Text>
        <Button title="新增漫展计划" icon="plus" variant="primary" onPress={() => (needAdmin() ? undefined : setEditing('new'))} />
      </View>
      {!canManage ? <Hint>当前是摄影师账号：可查看漫展信息，新增/改图/删除需要店长登录。</Hint> : null}
      {items.length === 0 ? (
        <Empty title="还没有漫展计划" description="发布漫展后，档期页会关联对应场馆与场照模式" actionTitle="新增漫展计划" onAction={() => setEditing('new')} />
      ) : (
        items.map((cc) => {
          const posters = (cc.media ?? []).filter((m) => m.kind === 'poster' || !m.kind)
          return (
            <Card key={cc.id} style={{ gap: s.sm }}>
              <View style={styles.rowBetween}>
                <Text style={styles.cardTitle} numberOfLines={1}>
                  {cc.name}
                </Text>
                <Badge tone="secondary" label={`排序 ${cc.sort}`} />
              </View>
              <Text style={styles.cardSub}>
                {cc.start_date} ~ {cc.end_date}
              </Text>
              <Text style={styles.cardSub}>📍 {cc.location || '未填场馆'}</Text>
              {cc.cover_url ? (
                <ExpoImage source={{ uri: cc.cover_url }} style={styles.banner} contentFit="cover" />
              ) : (
                <Inset>
                  <Text style={styles.cardSub}>暂无宣传图</Text>
                </Inset>
              )}

              {posters.length ? (
                <View style={{ gap: 4 }}>
                  <Text style={styles.cardSub}>宣传图（{posters.length} 张，小图可长按删除）</Text>
                  <View style={styles.posterRow}>
                    {posters.map((m) => (
                      <Pressable
                        key={m.id}
                        onLongPress={() =>
                          Alert.alert('删除这张宣传图？', '删除后小程序漫展相册里也会消失', [
                            { text: '取消', style: 'cancel' },
                            { text: '删除', style: 'destructive', onPress: () => void removeMedia(cc, m.id) },
                          ])
                        }
                      >
                        <View style={styles.posterThumb}>
                          <ExpoImage source={{ uri: m.url }} style={{ width: '100%', height: '100%' }} contentFit="cover" />
                        </View>
                      </Pressable>
                    ))}
                  </View>
                </View>
              ) : null}

              {/* 操作行常驻显示（不再藏进卡片底部） */}
              <View style={styles.rowWrap}>
                <Button title="编辑" icon="edit" size="md" onPress={() => setEditing(cc)} />
                <Button
                  title={busyId === cc.id ? '处理中…' : '上传封面'}
                  icon="upload"
                  size="md"
                  loading={busyId === cc.id}
                  onPress={() => void uploadCover(cc)}
                />
                <Button title="加宣传图" icon="plus" size="md" onPress={() => void addPoster(cc)} />
                <Button
                  title="删除"
                  icon="trash"
                  size="md"
                  variant="danger"
                  onPress={() =>
                    Alert.alert('删除这个漫展计划？', '已关联的档期不受影响', [
                      { text: '取消', style: 'cancel' },
                      { text: '删除', style: 'destructive', onPress: () => void remove.run(cc) },
                    ])
                  }
                />
              </View>
            </Card>
          )
        })
      )}
      <ComicSheet
        editing={editing}
        onClose={() => setEditing(null)}
        onDone={() => {
          setEditing(null)
          onChanged()
        }}
      />
    </View>
  )
}

function ComicSheet({
  editing,
  onClose,
  onDone,
}: {
  editing: ComicCon | 'new' | null
  onClose: () => void
  onDone: () => void
}) {
  const isNew = editing === 'new'
  const base = editing && editing !== 'new' ? editing : null
  const [name, setName] = useState('')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [location, setLocation] = useState('')
  const [sort, setSort] = useState('0')
  const [coverUrl, setCoverUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!editing) return
    setName(base?.name ?? '')
    setStart(base?.start_date ?? '')
    setEnd(base?.end_date ?? '')
    setLocation(base?.location ?? '')
    setSort(String(base?.sort ?? 0))
    setCoverUrl(base?.cover_url ?? '')
    setError(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing])

  async function pickCover() {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync()
    if (!perm.granted) {
      setError('没有相册权限')
      return
    }
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 })
    if (res.canceled || !res.assets[0]) return
    try {
      setBusy(true)
      const url = await api.upload(res.assets[0].uri)
      setCoverUrl(url)
    } catch (e) {
      setError(e instanceof Error ? e.message : '上传失败')
    } finally {
      setBusy(false)
    }
  }

  async function submit() {
    if (!name.trim()) return setError('请填写漫展名称')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) {
      return setError('起止日期请用 YYYY-MM-DD')
    }
    if (end < start) return setError('结束日期不能早于开始日期')
    setBusy(true)
    setError(null)
    try {
      const body = {
        name: name.trim(),
        coverUrl: coverUrl || undefined,
        startDate: start,
        endDate: end,
        location: location.trim() || undefined,
        sort: Number(sort) || 0,
      }
      if (base) await api.updateComicCon(base.id, body)
      else await api.createComicCon(body)
      onDone()
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      open={!!editing}
      title={isNew ? '发布漫展计划' : '编辑漫展计划'}
      onClose={onClose}
      footer={<Button title="保存" variant="primary" size="lg" block loading={busy} onPress={submit} />}
    >
      <View style={{ gap: s.sm }}>
        <Field label="漫展名称" value={name} onChange={setName} required placeholder="例如：广州国际摄影器材展" />
        <Field label="开始日期" value={start} onChange={setStart} placeholder="YYYY-MM-DD" />
        <Field label="结束日期" value={end} onChange={setEnd} placeholder="YYYY-MM-DD" />
        <Field label="场馆位置" value={location} onChange={setLocation} placeholder="例如：琶洲保利世贸博览馆" />
        <Field label="展示排序" value={sort} onChange={setSort} keyboardType="number-pad" />
        <Button title={coverUrl ? '重新选择封面' : '上传封面'} icon="upload" onPress={pickCover} loading={busy} />
        {coverUrl ? <ExpoImage source={{ uri: coverUrl }} style={styles.banner} contentFit="cover" /> : null}
        <Text style={styles.cardSub}>多张宣传图在保存后到卡片上点「加宣传图」添加。</Text>
        {error ? <Text style={styles.error}>{error}</Text> : null}
      </View>
    </Sheet>
  )
}

/* ---------------- 套餐价格 ---------------- */

function PricesTab({ packages, onChanged }: { packages: ContentPackage[]; onChanged: () => void }) {
  const [editing, setEditing] = useState<ContentPackage | null>(null)

  return (
    <View style={{ gap: s.md }}>
      <Hint>点每张套餐卡右上角的「编辑」直接改价；按元输入，内部自动换算成分提交（PATCH /api/admin/content/packages/:id）。</Hint>
      {packages.length === 0 ? (
        <Empty title="暂无套餐价格配置" description="套餐由桌面端内容管理维护" />
      ) : (
        packages.map((p) => (
          <Card key={p.id} style={{ gap: s.xs }}>
            <View style={styles.rowBetween}>
              <View style={styles.priceHead}>
                <Text style={styles.cardTitle} numberOfLines={1}>
                  {p.name}
                </Text>
                <Badge tone="muted" label={String(p.kind ?? '')} />
              </View>
              {/* 2026-12-06：编辑入口从卡片底部的「编辑价格 ›」提到右上角，图标+文字主色按钮 */}
              <Button title="编辑" icon="edit" variant="primary" onPress={() => setEditing(p)} />
            </View>
            <Text style={styles.cardSub}>
              基准价（青麟）{yuan(p.price)}
              {' · '}
              夏七价 {yuan(p.price_xiaqi ?? p.price)}
            </Text>
            {p.description ? <Text style={styles.cardSub}>{p.description}</Text> : null}
            {p.duration_min || p.retouch_count ? (
              <Text style={styles.priceHint}>
                {p.duration_min ? `时长 ${p.duration_min} 分钟` : ''}
                {p.duration_min && p.retouch_count ? ' · ' : ''}
                {p.retouch_count ? `精修 ${p.retouch_count} 张` : ''}
              </Text>
            ) : null}
          </Card>
        ))
      )}
      <PackageSheet
        item={editing}
        onClose={() => setEditing(null)}
        onDone={() => {
          setEditing(null)
          onChanged()
        }}
      />
    </View>
  )
}

function PackageSheet({ item, onClose, onDone }: { item: ContentPackage | null; onClose: () => void; onDone: () => void }) {
  const [price, setPrice] = useState('')
  const [priceXiaqi, setPriceXiaqi] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    // 后端 price 单位是「分」，界面一律按「元」输入/回显
    setPrice(item ? yuanPlain(item.price) : '')
    setPriceXiaqi(item?.price_xiaqi != null ? yuanPlain(item.price_xiaqi) : '')
    setError(null)
  }, [item])

  async function submit() {
    if (!item) return
    const p = Number(price)
    if (!price.trim() || !Number.isFinite(p) || p < 0) return setError('基准价请按元填写，例如 238')
    const xiaqi = priceXiaqi.trim() ? Number(priceXiaqi) : null
    if (xiaqi != null && (!Number.isFinite(xiaqi) || xiaqi < 0)) return setError('夏七价请按元填写，例如 178')
    setBusy(true)
    setError(null)
    try {
      // 真因：后端 PACKAGE_PATCH 只认 camelCase（priceXiaqi），以前传 price_xiaqi 被 zod strip 掉，
      // 于是「价格改了没反应」。这里同时把元换算成分。
      await api.updatePackage(item.id, {
        price: Math.round(p * 100),
        priceXiaqi: xiaqi == null ? null : Math.round(xiaqi * 100),
      })
      onDone()
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      open={!!item}
      title={`套餐价格 · ${item?.name ?? ''}`}
      onClose={onClose}
      footer={<Button title="保存" variant="primary" size="lg" block loading={busy} onPress={submit} />}
    >
      <View style={{ gap: s.sm }}>
        <Field
          label="基准价格（元）"
          value={price}
          onChange={setPrice}
          keyboardType="numeric"
          required
          hint="青麟使用基准价；按元录入，保存时自动换算成分"
        />
        <Field
          label="夏七专属价（元）"
          value={priceXiaqi}
          onChange={setPriceXiaqi}
          keyboardType="numeric"
          hint="留空表示与基准价一致"
        />
        {error ? <Text style={styles.error}>{error}</Text> : null}
      </View>
    </Sheet>
  )
}

const styles = StyleSheet.create({
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: s.sm },
  rowWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: s.sm },
  cardTitle: { fontSize: 15, fontWeight: '700', color: c.ink, flexShrink: 1 },
  cardSub: { fontSize: 12, color: c.muted, lineHeight: 18 },
  mono: { fontSize: 12, color: c.ink2, fontVariant: ['tabular-nums'] },
  error: { fontSize: 12, color: c.danger },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: s.md },
  cell: { width: '47.5%', gap: 4 },
  cover: { aspectRatio: 3 / 4, borderRadius: r.md, overflow: 'hidden', backgroundColor: c.cardDeep },
  featuredBadge: {
    position: 'absolute',
    top: 6,
    left: 6,
    backgroundColor: c.ink,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: r.sm,
  },
  featuredText: { fontSize: 10, color: c.white, fontWeight: '700' },
  cellTitle: { fontSize: 12, color: c.ink, fontWeight: '600' },
  tinyBtn: {
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: r.sm,
    backgroundColor: c.cardDeep,
  },
  tinyText: { fontSize: 11, color: c.ink2 },
  banner: { width: '100%', height: 110, borderRadius: r.md, backgroundColor: c.cardDeep },
  sectionLabel: { fontSize: 13, fontWeight: '700', color: c.ink },
  priceHead: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: s.xs },
  priceHint: { fontSize: 11, color: c.muted },
  cellCat: { fontSize: 10, color: c.muted },
  editChip: {
    position: 'absolute',
    right: 6,
    bottom: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: r.sm,
    backgroundColor: 'rgba(17,21,29,0.62)',
  },
  editChipText: { fontSize: 10, color: c.white, fontWeight: '700' },
  posterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: s.xs },
  posterThumb: { width: 64, height: 64, borderRadius: r.sm, overflow: 'hidden', backgroundColor: c.cardDeep },
})
