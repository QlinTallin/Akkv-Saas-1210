import { Redirect } from 'expo-router'
import { ActivityIndicator, StyleSheet, View } from 'react-native'
import { useAuth } from '@/auth/AuthProvider'
import { c } from '@/theme/tokens'
import { useAccent } from '@/theme/ThemeProvider'

/** 启动路由：登录了进工作台，没登录去登录页 */
export default function Index() {
  const { ready, user } = useAuth()
  const a = useAccent()
  if (!ready) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={a.primary} />
      </View>
    )
  }
  return <Redirect href={user ? '/(app)/workbench' : '/login'} />
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: c.bg },
})
