import type { ElementConstructor, ButtonProps, TextProps } from 'claude-code'

type Parts = {
  Box: ElementConstructor<any>
  Button: ElementConstructor<ButtonProps>
  Text: ElementConstructor<TextProps>
}

// The only place icons live. Stand-in until the icon/tooltip decision.
export function ActionButtons(
  { ui: { Box, Button, Text }, onDone, onSnooze, onSkip }:
    { ui: Parts; onDone: () => unknown; onSnooze: () => unknown; onSkip: () => unknown },
) {
  // hover needs a keyed Box around or a named scope; a scope per button keeps the Boxes plain
  const hover = (scope: string) => ({ bold: true, scope })
  return (
    <Box flexDirection="column">
      <Box>
        <Button key="done" label="done" hotkey="d" hover={hover('done')} onPress={onDone} />
        <Text> </Text>
        <Button key="snooze" label="snooze" hotkey="s" hover={hover('snooze')} onPress={onSnooze} />
        <Text> </Text>
        <Button key="skip" label="skip" hotkey="k" hover={hover('skip')} onPress={onSkip} />
      </Box>
      <Text dimColor>d done · s snooze · k skip (leg day)</Text>
    </Box>
  )
}
