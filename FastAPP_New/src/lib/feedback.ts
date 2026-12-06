import Taro from '@tarojs/taro'

/** 统一反馈：Toast / 确认框 / 复制。全部走原生能力，保证与老版观感一致 */
export const toast = {
  success(title: string): void {
    void Taro.showToast({ title, icon: 'success', duration: 1500 })
  },
  error(title: string): void {
    void Taro.showToast({ title, icon: 'none', duration: 2000 })
  },
  info(title: string): void {
    void Taro.showToast({ title, icon: 'none', duration: 1800 })
  },
  loading(title = '加载中'): void {
    void Taro.showLoading({ title, mask: true })
  },
  hide(): void {
    void Taro.hideLoading()
  },
}

export interface ConfirmOptions {
  title: string
  content?: string
  confirmText?: string
  cancelText?: string
  /** 危险操作（取消订单、删除）用红色确认键 */
  danger?: boolean
}

export async function confirm(options: ConfirmOptions): Promise<boolean> {
  const res = await Taro.showModal({
    title: options.title,
    content: options.content ?? '',
    confirmText: options.confirmText ?? '确定',
    cancelText: options.cancelText ?? '取消',
    confirmColor: options.danger ? '#d1435b' : '#a94e66',
  })
  return Boolean(res.confirm)
}

export interface CopyTextOptions {
  /** 写入剪贴板失败时的提示：微信可能按安全策略拒绝 setClipboardData，调用方要给可手动选中的文本兜底 */
  fallbackTip?: string
}

/**
 * 复制文本：成功返回 true；失败返回 false 并提示手动复制。
 * 注意：不要静默失败——小程序端 setClipboardData 在部分环境会直接 reject。
 */
export async function copyText(text: string, tip = '已复制', options: CopyTextOptions = {}): Promise<boolean> {
  if (!text.trim()) {
    toast.info('没有可复制的内容')
    return false
  }
  try {
    await Taro.setClipboardData({ data: text })
    toast.success(tip)
    return true
  } catch (error) {
    console.warn('[copyText] 写入剪贴板失败，已降级为手动复制提示', error)
    toast.error(options.fallbackTip ?? '微信不允许自动写入剪贴板，请长按链接手动复制')
    return false
  }
}
