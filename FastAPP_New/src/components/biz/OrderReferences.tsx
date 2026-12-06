import { Image, View } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { useState } from 'react'
import { api } from '@/api'
import { toApiError } from '@/api/errors'
import { uploadFile } from '@/api/http'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Field } from '@/components/ui/Field'
import { FormSection } from '@/components/ui/FormSection'
import { invalidate, useQuery } from '@/hooks/useQuery'
import { toast } from '@/lib/feedback'
import { formatMessageTime } from '@/shared/format'
import type { OrderReference } from '@/shared/types'

const MAX_DRAFT = 9

/**
 * 「拍摄参考」区 —— 客户传参考图 + 一句想拍的东西，工作室也能回图。
 *
 * 接口是并行开发中的 POST/GET /api/orders/:id/references（多图 + note）：
 * 后端没上线时订单详情会 404，这里降级成「后端待更新」提示，不把页面搞崩，
 * 也避免先上传图片留下孤儿文件（确认 404 后连图都不传）。
 */
export function OrderReferences({ orderId }: { orderId: string }) {
  const {
    data,
    loading: refsLoading,
    error: refsError,
    errorCode: refsErrorCode,
    reload,
  } = useQuery(`order-references:${orderId}`, () => api.orderReferences(orderId), {
    enabled: Boolean(orderId),
    ttl: 0,
  })

  // 后端还没实现时 GET 会 404（code=ROUTE_NOT_FOUND / NOT_FOUND）
  const [backendMissing, setBackendMissing] = useState(false)
  const missing =
    backendMissing || refsErrorCode === 'ROUTE_NOT_FOUND' || refsErrorCode === 'NOT_FOUND'

  const references = normalizeReferences(data)

  const [draftPaths, setDraftPaths] = useState<string[]>([])
  const [note, setNote] = useState('')
  const [submitting, setSubmitting] = useState(false)

  async function chooseImages() {
    if (draftPaths.length >= MAX_DRAFT) {
      toast.info(`一次最多传 ${MAX_DRAFT} 张`)
      return
    }
    try {
      const res = await Taro.chooseImage({
        count: MAX_DRAFT - draftPaths.length,
        sizeType: ['compressed'],
        sourceType: ['album', 'camera'],
      })
      setDraftPaths((prev) => [...prev, ...res.tempFilePaths].slice(0, MAX_DRAFT))
    } catch {
      // 用户点了取消，不提示
    }
  }

  function removeDraft(index: number) {
    setDraftPaths((prev) => prev.filter((_, i) => i !== index))
  }

  function previewReference(current: string) {
    const urls = references.map((item) => item.url).filter(Boolean)
    if (!current || !urls.length) return
    Taro.previewImage({ current, urls })
  }

  async function submit() {
    if (!draftPaths.length && !note.trim()) {
      toast.info('选几张参考图，或写一句想拍的东西')
      return
    }
    if (missing) {
      toast.error('后端待更新：参考图接口还在上线中')
      return
    }
    if (refsLoading) {
      toast.info('正在读取参考图列表，稍等一下')
      return
    }
    setSubmitting(true)
    try {
      // 先逐张上传拿到 URL，再一次性提交多图 + 一句话（接口契约）
      const urls: string[] = []
      for (const path of draftPaths) {
        urls.push(await uploadFile(path))
      }
      await api.addOrderReferences(orderId, { urls, note: note.trim() || undefined })
      setDraftPaths([])
      setNote('')
      toast.success('已发给工作室，会一起放进拍摄计划')
      invalidate(`order-references:${orderId}`)
      await reload()
    } catch (e) {
      const err = toApiError(e)
      if (err.status === 404) {
        setBackendMissing(true)
        toast.error('后端待更新：参考图接口还在上线中')
      } else {
        toast.error(err.message)
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <FormSection
      title="拍摄参考"
      subtitle="传几张图 + 一句话，说清你想拍的感觉；工作室也会回参考，最后一起进拍摄计划"
      extra={references.length > 0 ? <Badge tone="muted">{references.length} 张</Badge> : null}
    >
      <View className="flex flex-col gap-3">
        {missing ? (
          <View className="rounded-xl bg-warning/10 px-3 py-2 text-[12px] leading-relaxed text-warning">
            参考图接口还在上线中（后端待更新）。先把想拍的东西写在「与工作室沟通」里，上线后这里就能直接传图。
          </View>
        ) : refsError ? (
          <View className="rounded-xl bg-destructive/10 px-3 py-2 text-[12px] leading-relaxed text-destructive">
            参考图没加载出来：{refsError}
            <View className="mt-1 text-primary" onClick={() => void reload()}>
              点我重试
            </View>
          </View>
        ) : null}

        {references.length > 0 ? (
          <View className="flex flex-col gap-3">
            {references.map((reference) => {
              const mine = reference.sender === 'customer'
              return (
                <View
                  key={reference.id || reference.url || reference.note}
                  className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}
                >
                  <View className={`max-w-[85%] rounded-2xl p-2 ${mine ? 'bg-primary' : 'bg-border/40'}`}>
                    {reference.url ? (
                      <Image
                        className="h-28 w-28 rounded-xl"
                        src={reference.url}
                        mode="aspectFill"
                        lazyLoad
                        onClick={() => previewReference(reference.url)}
                      />
                    ) : null}
                    {reference.note ? (
                      <View
                        className={`${reference.url ? 'mt-1.5' : ''} px-1 text-[12px] leading-relaxed ${
                          mine ? 'text-white' : 'text-foreground'
                        }`}
                      >
                        {reference.note}
                      </View>
                    ) : null}
                  </View>
                  <View className="mt-1 text-[10px] text-muted-foreground">
                    {mine ? '我' : '工作室'} · {formatMessageTime(reference.createdAt)}
                  </View>
                </View>
              )
            })}
          </View>
        ) : (
          <View className="rounded-xl bg-background/60 px-3 py-3 text-center text-[12px] leading-relaxed text-muted-foreground">
            还没有参考图。比如：想要的照片风格、妆造参考、想拍的动作，都可以直接传上来。
          </View>
        )}

        {draftPaths.length > 0 ? (
          <View className="flex flex-row flex-wrap gap-2">
            {draftPaths.map((path, index) => (
              <View key={`${path}-${index}`} className="relative h-20 w-20 overflow-hidden rounded-xl bg-border/40">
                <Image className="h-full w-full" src={path} mode="aspectFill" />
                <View
                  className="absolute right-0.5 top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-black/60"
                  onClick={() => removeDraft(index)}
                >
                  <View className="i-mdi-close text-[12px] text-white" />
                </View>
              </View>
            ))}
          </View>
        ) : null}

        <Button variant="default" block onClick={() => void chooseImages()}>
          {draftPaths.length > 0 ? `继续选图（还能选 ${MAX_DRAFT - draftPaths.length} 张）` : '选参考图（最多 9 张）'}
        </Button>

        <Field
          value={note}
          onChange={setNote}
          multiline
          maxlength={300}
          placeholder="例如：想拍出雨天便利店的氛围，颜色偏冷，人物放松一点"
          hint={`${note.trim().length}/300`}
        />

        <Button
          variant="primary"
          block
          loading={submitting}
          disabled={!draftPaths.length && !note.trim()}
          onClick={() => void submit()}
        >
          发给工作室
        </Button>
      </View>
    </FormSection>
  )
}

/**
 * 容错解析：后端并行在做的契约是 `{ files: [{ id, url, createdAt, by }], notes: [...] }`；
 * 开发期也可能返回 `{ references: [...] }`、直接数组或 `{ items: [...] }`，字段是 snake_case。
 * 这里统一洗成 OrderReference（文字说明折成 url 为空的条目，UI 只渲染文字气泡）。
 */
function normalizeReferences(data: unknown): OrderReference[] {
  if (!data) return []
  const payload = data as { files?: unknown; notes?: unknown; references?: unknown; items?: unknown }
  const raw = Array.isArray(data) ? data : (payload.files ?? payload.references ?? payload.items)
  const out: OrderReference[] = []

  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue
      const row = item as Record<string, unknown>
      const url = String(row.url ?? row.src ?? '')
      if (!url) continue
      out.push({
        id: String(row.id ?? url),
        url,
        note: textOf(row.note ?? row.body ?? row.text),
        sender: senderOf(row.by ?? row.sender),
        createdAt: String(row.createdAt ?? row.created_at ?? ''),
      })
    }
  }

  // 纯文字说明（可能挂在一张图下面，也可能是对话式留言）
  if (Array.isArray(payload.notes)) {
    for (const item of payload.notes) {
      const row = item && typeof item === 'object' ? (item as Record<string, unknown>) : null
      const text = row ? textOf(row.body ?? row.note ?? row.text ?? row.content) : textOf(item)
      if (!text) continue
      out.push({
        id: String(row?.id ?? `note-${out.length}`),
        url: String(row?.url ?? ''),
        note: text,
        sender: senderOf(row?.by ?? row?.sender),
        createdAt: String(row?.createdAt ?? row?.created_at ?? ''),
      })
    }
  }

  return out.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
}

function textOf(value: unknown): string | undefined {
  return value === null || value === undefined ? undefined : String(value).trim() || undefined
}

function senderOf(value: unknown): 'customer' | 'studio' {
  const role = String(value ?? '').toLowerCase()
  return role === 'studio' || role === 'merchant' || role === 'admin' || role === 'photographer'
    ? 'studio'
    : 'customer'
}
