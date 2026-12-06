import { Tabs } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Icon, type IconName } from '@/components/ui/Icon'
import { useAccent } from '@/theme/ThemeProvider'
import { c } from '@/theme/tokens'

function tabIcon(name: IconName) {
  return ({ color }: { color: string }) => <Icon name={name} size={22} color={color} />
}

/** 与原版 4 个 Tab 一一对应：档期管理 / 营销管理 / 工作台 / 我的（默认进档期管理） */
export default function TabsLayout() {
  const a = useAccent()
  const insets = useSafeAreaInsets()
  return (
    <Tabs
      initialRouteName="schedule"
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: a.primary,
        tabBarInactiveTintColor: c.muted,
        tabBarStyle: {
          backgroundColor: c.card,
          borderTopColor: c.border,
          height: 58 + insets.bottom,
          paddingBottom: insets.bottom,
          paddingTop: 6,
        },
        tabBarLabelStyle: { fontSize: 11 },
        sceneStyle: { backgroundColor: c.bg },
      }}
    >
      <Tabs.Screen name="schedule" options={{ title: '档期管理', tabBarIcon: tabIcon('schedule') }} />
      <Tabs.Screen name="marketing" options={{ title: '营销管理', tabBarIcon: tabIcon('megaphone') }} />
      <Tabs.Screen name="workbench" options={{ title: '工作台', tabBarIcon: tabIcon('workbench') }} />
      <Tabs.Screen name="profile" options={{ title: '我的', tabBarIcon: tabIcon('me') }} />
    </Tabs>
  )
}

