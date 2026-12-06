import { ActivityIndicator, StyleSheet, View } from 'react-native'
import { Redirect, Stack } from 'expo-router'
import { useAuth } from '@/auth/AuthProvider'
import { c } from '@/theme/tokens'
import { useAccent } from '@/theme/ThemeProvider'

/**
 * 与原版一致：(app) 只有一层 Stack，Tab 在 (app)/(tabs)/_layout.tsx 里，
 * 订单/交付/客片/券/我的子页都是 (app) 下的同级 Stack 路由。
 */
export default function AppLayout() {
  const { ready, user, isStaff } = useAuth()
  const a = useAccent()

  if (!ready) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={a.primary} />
      </View>
    )
  }
  if (!user || !isStaff) return <Redirect href="/" />

  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg } }}>
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="orders" />
      <Stack.Screen name="delivery" />
      <Stack.Screen name="samples" />
      <Stack.Screen name="coupons" />
      <Stack.Screen name="profile" />
    </Stack>
  )
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: c.bg },
})
