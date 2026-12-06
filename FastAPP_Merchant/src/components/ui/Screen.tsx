import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useAccent } from '@/theme/ThemeProvider'
import { c, s } from '@/theme/tokens'

interface Props {
  children: React.ReactNode
  /** 底部固定操作栏 */
  footer?: React.ReactNode
  refreshing?: boolean
  onRefresh?: () => void
  scroll?: boolean
  padded?: boolean
  /** 需要程序化滚动（例如工作台点「今天的安排」滚到订单列表）时传入 */
  scrollRef?: React.RefObject<ScrollView | null>
}

/**
 * 页面壳：安全区、滚动、下拉刷新、底部操作栏都在这里。
 * 页面本身只写内容，不再重复 SafeAreaView + ScrollView + padding。
 */
export function Screen({ children, footer, refreshing, onRefresh, scroll = true, padded = true, scrollRef }: Props) {
  const insets = useSafeAreaInsets()
  const a = useAccent()
  const body = padded ? <View style={styles.pad}>{children}</View> : children
  return (
    <View style={styles.root}>
      {scroll ? (
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={{ paddingBottom: footer ? 120 : 32 }}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            onRefresh ? (
              <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={a.primary} />
            ) : undefined
          }
        >
          {body}
        </ScrollView>
      ) : (
        <View style={{ flex: 1 }}>{body}</View>
      )}
      {footer ? (
        <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, s.md) }]}>{footer}</View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: c.bg },
  pad: { padding: s.lg, gap: s.md },
  footer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: s.lg,
    paddingTop: s.md,
    backgroundColor: c.bg,
    borderTopWidth: 1,
    borderTopColor: c.border,
    flexDirection: 'row',
    alignItems: 'center',
    gap: s.md,
  },
})
