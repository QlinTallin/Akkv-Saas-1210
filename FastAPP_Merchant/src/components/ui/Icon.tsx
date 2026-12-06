import type { ComponentType } from 'react'
import {
  AlertCircle,
  ArrowRight,
  CalendarClock,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  CreditCard,
  DollarSign,
  ExternalLink,
  HardDrive,
  Images,
  KeyRound,
  LayoutGrid,
  Link as LinkGlyph,
  LogOut,
  Mail,
  MapPin,
  Megaphone,
  MessageSquare,
  Monitor,
  Moon,
  Package,
  Pencil,
  Play,
  Plus,
  Receipt,
  RotateCcw,
  Settings,
  Sparkles,
  Star,
  Sun,
  Ticket,
  Trash2,
  Upload,
  User,
  Wrench,
  X,
} from 'lucide-react-native'
import { c } from '@/theme/tokens'

/**
 * 线性图标 —— 原版就是 lucide-react-native，这里恢复成同一套。
 *
 * 历史：本文件曾用纯 RN（View + borderWidth）自绘图标，是因为当时项目里没装
 * lucide；现在按原版依赖装上了 `lucide-react-native`（依赖 `react-native-svg`），
 * 于是把「图标名 → lucide 组件」映射回 lucide，调用点（<Icon name="..." />）
 * 一行都不用改，图标风格、线宽、可访问性都和原版一致。
 *
 * 约定：只使用传入的 color，禁止写死颜色；size 默认 22，strokeWidth 默认 1.6。
 */
export type IconName =
  | 'workbench'
  | 'orders'
  | 'schedule'
  | 'photos'
  | 'me'
  | 'camera'
  | 'upload'
  | 'arrow'
  | 'megaphone'
  | 'wrench'
  | 'chevron-right'
  | 'chevron-left'
  | 'chevron-down'
  | 'plus'
  | 'check'
  | 'check-circle'
  | 'alert-circle'
  | 'rotate-ccw'
  | 'trash'
  | 'clock'
  | 'hard-drive'
  | 'key'
  | 'log-out'
  | 'mail'
  | 'monitor'
  | 'moon'
  | 'sun'
  | 'settings'
  | 'link'
  | 'message'
  | 'credit-card'
  | 'package'
  | 'external'
  | 'close'
  | 'play'
  | 'edit'
  | 'star'
  | 'ticket'
  | 'map-pin'
  | 'dollar'
  | 'sparkles'

interface Props {
  name: IconName
  size?: number
  color?: string
  strokeWidth?: number
}

interface GlyphProps {
  size?: number
  color?: string
  strokeWidth?: number
}

const ICONS: Record<IconName, ComponentType<GlyphProps>> = {
  workbench: LayoutGrid,
  orders: Receipt,
  schedule: CalendarClock,
  photos: Images,
  me: User,
  camera: Camera,
  upload: Upload,
  arrow: ArrowRight,
  megaphone: Megaphone,
  wrench: Wrench,
  'chevron-right': ChevronRight,
  'chevron-left': ChevronLeft,
  'chevron-down': ChevronDown,
  plus: Plus,
  check: Check,
  'check-circle': CheckCircle2,
  'alert-circle': AlertCircle,
  'rotate-ccw': RotateCcw,
  trash: Trash2,
  clock: Clock,
  'hard-drive': HardDrive,
  key: KeyRound,
  'log-out': LogOut,
  mail: Mail,
  monitor: Monitor,
  moon: Moon,
  sun: Sun,
  settings: Settings,
  link: LinkGlyph,
  message: MessageSquare,
  'credit-card': CreditCard,
  package: Package,
  external: ExternalLink,
  close: X,
  play: Play,
  edit: Pencil,
  star: Star,
  ticket: Ticket,
  'map-pin': MapPin,
  dollar: DollarSign,
  sparkles: Sparkles,
}

export function Icon({ name, size = 22, color = c.ink2, strokeWidth = 1.6 }: Props) {
  const Glyph = ICONS[name]
  if (!Glyph) return null
  return <Glyph size={size} color={color} strokeWidth={strokeWidth} />
}
