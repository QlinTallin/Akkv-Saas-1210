import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { c, r, s } from '@/theme/tokens'

interface Props {
  open: boolean
  title: string
  onClose: () => void
  children: React.ReactNode
  footer?: React.ReactNode
}

/** 底部弹层：所有"点一下弹出来填东西"的地方都用它，别再每页自己写 Modal */
export function Sheet({ open, title, onClose, children, footer }: Props) {
  const insets = useSafeAreaInsets()
  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.mask}>
        <Pressable style={styles.maskTap} onPress={onClose} />
        <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, s.lg) }]}>
          <View style={styles.header}>
            <Text style={styles.title}>{title}</Text>
            <Pressable onPress={onClose} hitSlop={10}>
              <Text style={styles.close}>关闭</Text>
            </Pressable>
          </View>
          <ScrollView style={{ maxHeight: 420 }} contentContainerStyle={{ gap: s.md }}>
            {children}
          </ScrollView>
          {footer ? <View style={styles.footer}>{footer}</View> : null}
        </View>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  mask: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(17,21,29,0.45)' },
  maskTap: { flex: 1 },
  sheet: {
    backgroundColor: c.bg,
    borderTopLeftRadius: r.xl,
    borderTopRightRadius: r.xl,
    paddingHorizontal: s.lg,
    paddingTop: s.lg,
    gap: s.md,
  },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: 16, fontWeight: '700', color: c.ink },
  close: { fontSize: 14, color: c.muted },
  footer: { paddingTop: s.sm, gap: s.sm },
})
