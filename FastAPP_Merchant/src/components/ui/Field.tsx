import { StyleSheet, Text, TextInput, View } from 'react-native'
import { c, r, s } from '@/theme/tokens'

interface Props {
  label: string
  value: string
  onChange: (v: string) => void
  placeholder?: string
  keyboardType?: 'default' | 'numeric' | 'phone-pad' | 'number-pad'
  secure?: boolean
  error?: string
  hint?: string
  maxLength?: number
  required?: boolean
  multiline?: boolean
  editable?: boolean
}

export function Field({
  label,
  value,
  onChange,
  placeholder,
  keyboardType = 'default',
  secure,
  error,
  hint,
  maxLength,
  required,
  multiline,
  editable = true,
}: Props) {
  return (
    <View style={styles.wrap}>
      <View style={styles.labelRow}>
        {required ? <Text style={styles.star}>*</Text> : null}
        <Text style={styles.label}>{label}</Text>
      </View>
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor="rgba(139,147,163,0.8)"
        keyboardType={keyboardType}
        secureTextEntry={secure}
        maxLength={maxLength}
        editable={editable}
        multiline={multiline}
        style={[
          styles.input,
          multiline && styles.multiline,
          !editable && styles.readonly,
          !!error && styles.inputError,
        ]}
      />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {!error && hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { gap: 6 },
  labelRow: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  star: { color: c.danger, fontSize: 13 },
  label: { fontSize: 13, color: c.ink2, fontWeight: '600' },
  input: {
    backgroundColor: c.cardDeep,
    borderRadius: r.md,
    paddingHorizontal: s.md,
    paddingVertical: 12,
    fontSize: 15,
    color: c.ink,
    minHeight: 44,
  },
  multiline: { minHeight: 88, textAlignVertical: 'top' },
  readonly: { color: c.muted },
  inputError: { borderWidth: 1, borderColor: c.danger },
  error: { fontSize: 12, color: c.danger },
  hint: { fontSize: 12, color: c.muted },
})
