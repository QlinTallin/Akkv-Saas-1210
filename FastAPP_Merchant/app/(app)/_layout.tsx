import { Tabs } from 'expo-router'
import { c } from '@/theme/tokens'
import { Icon, type IconName } from '@/components/ui/Icon'
import { useAccent } from '@/theme/ThemeProvider'

function tabIcon(name: IconName) {
  // 用 expo-router 传下来的 color 上色：focused/inactive 由 tabBarActiveTintColor 决定，
  // 主题色切换时只需要改 tintColor，图标自动跟着变。
  return ({ color }: { color: string }) => <Icon name={name} size={22} color={color} />
}

export default function AppTabs() {
  const a = useAccent()
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: c.bg },
        headerShadowVisible: false,
        headerTitleStyle: { fontSize: 16, fontWeight: '700', color: c.ink },
        tabBarStyle: { backgroundColor: '#f2f4f8', borderTopColor: c.border, height: 58 },
        tabBarActiveTintColor: a.primary,
        tabBarInactiveTintColor: c.muted,
        tabBarLabelStyle: { fontSize: 11, marginBottom: 6 },
      }}
    >
      <Tabs.Screen name="workbench" options={{ title: '工作台', tabBarIcon: tabIcon('workbench') }} />
      <Tabs.Screen name="orders" options={{ title: '订单', tabBarIcon: tabIcon('orders') }} />
      <Tabs.Screen name="schedule" options={{ title: '排期', tabBarIcon: tabIcon('schedule') }} />
      <Tabs.Screen name="photos" options={{ title: '客片', tabBarIcon: tabIcon('photos') }} />
      <Tabs.Screen name="trip" options={{ href: null, title: '今日出行' }} />
      <Tabs.Screen name="me" options={{ title: '我的', tabBarIcon: tabIcon('me') }} />
    </Tabs>
  )
}
