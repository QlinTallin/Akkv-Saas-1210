import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { AuthProvider } from '@/auth/AuthProvider'
import { ThemeProvider } from '@/theme/ThemeProvider'
import { c } from '@/theme/tokens'

export default function RootLayout() {
  return (
    <ThemeProvider>
      <SafeAreaProvider>
        <AuthProvider>
          <StatusBar style="dark" />
          <Stack
            screenOptions={{
              headerStyle: { backgroundColor: c.bg },
              headerShadowVisible: false,
              headerTintColor: c.ink,
              headerTitleStyle: { fontSize: 16, fontWeight: '700' },
              contentStyle: { backgroundColor: c.bg },
            }}
          >
            <Stack.Screen name="index" options={{ headerShown: false }} />
            <Stack.Screen name="login" options={{ title: '工作室登录' }} />
            <Stack.Screen name="(app)" options={{ headerShown: false }} />
            <Stack.Screen name="order/[id]" options={{ title: '订单详情' }} />
            <Stack.Screen name="coupons" options={{ title: '券码核销' }} />
          </Stack>
        </AuthProvider>
      </SafeAreaProvider>
    </ThemeProvider>
  )
}
