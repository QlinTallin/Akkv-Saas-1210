import { View } from '@tarojs/components'
import { useRouter } from '@tarojs/taro'
import { useEffect, useMemo, useState } from 'react'
import { api } from '@/api'
import { SelectionWatermark } from '@/components/biz/SelectionWatermark'
import { RemoteImage } from '@/components/common/RemoteImage'
import { EmptyState } from '@/components/common/States'
import { PageShell } from '@/components/layout/PageShell'
import { Button } from '@/components/ui/Button'
import { invalidate, useMutation, useQuery } from '@/hooks/useQuery'
import { toast } from '@/lib/feedback'
import { back } from '@/lib/navigate'
import { FEATURES } from '@/shared/features'
import type { OrderFile } from '@/shared/types'

/**
 * 选图页（P0）—— 对齐桌面端「缩略图点选」的交互，不再只能点开大图一张张看。
 *
 * - 3 列正方形缩略图：点一下 = 选中/取消（不打开大图），长按或点右下角放大镜才看大图
 * - 选中项：右上角主色圆勾 + 半透明遮罩 + 左下角序号（第几个选的，对应精修顺序）
 * - 底部固定条提交，调 POST /api/orders/:id/select，只写 order_selections；
 *   订单状态仍由商家推进（选完 → 试修），前端不擅自改状态
 * - 待选图 = 后端 kind='preview' 的文件，提交的是 fileName（与摄影师 LrC 本地文件名一致）
 */
export default function SelectPhotosPage() {
  const router = useRouter()
  const id = router.params.id ?? ''

  // 不吃 30s 缓存：工作室可能刚补传了待选图
  const { data, loading, error, reload } = useQuery(`order-selections:${id}`, () => api.orderSelections(id), {
    enabled: Boolean(id),
    ttl: 0,
  })

  const files = useMemo(() => (data?.files ?? []).filter((file) => Boolean(file.url)), [data])
  const total = files.length

  const [picked, setPicked] = useState<string[]>([])
  const [initialized, setInitialized] = useState(false)
  /** 页内大图预览（带水印）：不用 Taro.previewImage —— 它没法叠水印，也拦不住长按保存 */
  const [previewFile, setPreviewFile] = useState<OrderFile | null>(null)

  // 首次拿到数据时回填已提交的选择（从详情页再次进来能看到上次选的）
  useEffect(() => {
    if (initialized || !data) return
    const available = new Set(files.map((file) => file.fileName))
    setPicked(
      data.selections
        .filter((selection) => selection.picked && available.has(selection.fileName))
        .map((selection) => selection.fileName),
    )
    setInitialized(true)
  }, [data, files, initialized])

  const submit = useMutation(() => api.submitSelections(id, picked), {
    onSuccess: () => {
      invalidate(`order:${id}`)
      invalidate('orders')
      invalidate(`order-selections:${id}`)
      toast.success('已提交，等工作室出试修')
      void back()
    },
    onError: (message) => toast.error(message),
  })

  /** 点一下是选中/取消；长按/放大镜才看大图（原话："只能点击放大去看"） */
  function toggle(fileName: string) {
    setPicked((prev) =>
      prev.includes(fileName) ? prev.filter((name) => name !== fileName) : [...prev, fileName],
    )
  }

  function preview(file: OrderFile) {
    setPreviewFile(file)
  }

  async function finish() {
    if (!picked.length) {
      toast.info('先点选几张想精修的图')
      return
    }
    await submit.run()
  }

  if (!id) {
    return (
      <PageShell empty emptyTitle="订单不存在" emptyDescription="请从「我的订单」重新进入">
        <View />
      </PageShell>
    )
  }

  return (
    <PageShell loading={loading && !data} error={error} onRetry={reload} padded={false}>
      {data ? (
        total === 0 ? (
          <View className="px-6 pt-16">
            <EmptyState
              icon="i-mdi-image-off-outline"
              title="工作室还没上传待选图"
              description="待选图（带水印的预览图）上传后会显示在这里，稍后再来看看"
              action={
                <Button variant="primary" onClick={() => void reload()}>
                  刷新试试
                </Button>
              }
            />
          </View>
        ) : (
          <>
            <View className="flex flex-col gap-4 px-4 pb-36 pt-4">
              <View className="flex flex-row items-start justify-between gap-3">
                <View className="min-w-0">
                  <View className="text-[20px] font-semibold leading-tight text-foreground">
                    已选 {picked.length} / {total}
                  </View>
                  <View className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
                    点一下选中，选好提交给工作室；长按或点右下角放大镜看大图
                  </View>
                </View>
                <Button variant="ghost" size="sm" disabled={submit.submitting} onClick={() => void finish()}>
                  完成
                </Button>
              </View>

              <View className="flex flex-row flex-wrap gap-2">
                {files.map((file) => {
                  const order = picked.indexOf(file.fileName) + 1
                  const selected = order > 0
                  return (
                    <View
                      key={file.id || file.fileName}
                      className="relative overflow-hidden rounded-xl bg-border/40"
                      style={{ width: 'calc((100% - 16px) / 3)' }}
                      onClick={() => toggle(file.fileName)}
                    >
                      <View style={{ paddingBottom: '100%' }} />
                      {/* 缩略图统一走 RemoteImage：固定正方形 + aspectFill + 失败占位/重载 */}
                      <RemoteImage
                        className="absolute inset-0"
                        src={file.url}
                        fallbackText="待选图加载失败"
                        onLongPress={() => preview(file)}
                      >
                        {selected ? <View className="absolute inset-0 bg-black/35" /> : null}
                        {FEATURES.selectionWatermark ? <SelectionWatermark /> : null}
                        {selected ? (
                          <View className="absolute right-1 top-1 z-10 flex h-5 w-5 items-center justify-center rounded-full bg-primary">
                            <View className="i-mdi-check text-[12px] text-white" />
                          </View>
                        ) : null}
                        {selected ? (
                          <View className="absolute bottom-1 left-1 z-10 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-black/60 px-1 text-[11px] text-white">
                            {order}
                          </View>
                        ) : null}
                        <View
                          className="absolute bottom-1 right-1 z-10 flex h-6 w-6 items-center justify-center rounded-full bg-black/40"
                          onClick={(event) => {
                            event.stopPropagation()
                            preview(file)
                          }}
                        >
                          <View className="i-mdi-magnify text-[14px] text-white" />
                        </View>
                      </RemoteImage>
                    </View>
                  )
                })}
              </View>
            </View>

            <View className="bottom-bar" style={{ paddingLeft: 16, paddingRight: 16 }}>
              <View className="flex flex-row items-center justify-between gap-3">
                <View className="min-w-0">
                  <View className="text-[11px] text-muted-foreground">已选</View>
                  <View className="text-[18px] font-semibold text-primary">{picked.length} 张</View>
                </View>
                <Button
                  variant="primary"
                  size="lg"
                  loading={submit.submitting}
                  disabled={!picked.length}
                  onClick={() => void finish()}
                >
                  确定，提交给工作室
                </Button>
              </View>
            </View>
          </>
        )
      ) : null}

      {previewFile ? <SelectPhotoPreview file={previewFile} onClose={() => setPreviewFile(null)} /> : null}
    </PageShell>
  )
}

/**
 * 选图页大图预览：全屏 view + 水印 + 关闭按钮。
 * 不用 Taro.previewImage —— 系统预览层没法叠水印，也挡不住长按保存。
 */
function SelectPhotoPreview({ file, onClose }: { file: OrderFile; onClose: () => void }) {
  return (
    <View className="fixed inset-0 z-50 flex flex-col bg-black" style={{ zIndex: 100 }}>
      <View className="flex flex-row items-center justify-between gap-3 px-4 pb-2 pt-4">
        <View className="min-w-0 flex-1">
          <View className="truncate text-[12px] font-medium text-white/85">{file.fileName}</View>
          <View className="mt-1 text-[11px] text-white/55">预览图带水印，不提供保存</View>
        </View>
        <View
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/15"
          onClick={onClose}
        >
          <View className="i-mdi-close text-[16px] text-white" />
        </View>
      </View>
      <View className="relative flex-1 overflow-hidden" onClick={onClose}>
        <RemoteImage className="absolute inset-0" src={file.url} mode="aspectFit" fallbackText="大图加载失败" />
        {FEATURES.selectionWatermark ? <SelectionWatermark variant="overlay" /> : null}
      </View>
      <View className="px-4 pb-6 pt-2 text-center text-[11px] text-white/55">
        点空白处关闭 · 水印图仅供选片，不要保存
      </View>
    </View>
  )
}
