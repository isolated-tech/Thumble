import { Pressable, StyleSheet, Text, View } from 'react-native';
import { controlDisplay, wingsGlance, xboxProfile } from '@tapping/controller';
import { fonts, pad } from './ui/design';

const faces = [['a', pad.a], ['b', pad.b], ['x', pad.x], ['y', pad.y]];
const box = (frame, origin, size) => ({ left: origin.x + frame.x * size.width, top: origin.y + frame.y * size.height, width: frame.width * size.width, height: frame.height * size.height });

/**
 * The two cards Wings puts in the top middle of an open foldable, between
 * the shoulder columns and out of thumb reach: things to read, plus Chat.
 * They replace the floating chat chip and connection pill of the standard
 * layout, and keep the pill's testID and actions.
 * @param {{ origin: {x: number, y: number}, size: {width: number, height: number}, profile: any, prefix: string,
 *   connected: boolean, connecting: boolean, rtt: number | null, chatState: string, hasChatControl: boolean,
 *   onChat: () => void, onPair: () => void, onEditLabels: () => void, onPillLayout: (rect: any) => void }} props
 */
export default function WingsGlance({ origin, size, profile, prefix, connected, connecting, rtt, chatState, hasChatControl, onChat, onPair, onEditLabels, onPillLayout }) {
  const labels = faces.map(([id, color]) => {
    const control = profile.controls.find(item => item.id === id);
    const standard = xboxProfile.controls.find(item => item.id === id)?.label;
    const label = control ? controlDisplay(control, prefix, profile).label : '';
    return { id, color, letter: standard ?? id.toUpperCase(), label, named: !!control && !!label && label !== standard && label !== 'Unbound' };
  });
  const anyNamed = labels.some(item => item.named);
  const status = connected ? (rtt != null ? `Connected · ${rtt} ms` : 'Connected') : connecting ? 'Connecting…' : 'Not connected · tap to pair';
  return <>
    <View testID="wings-glance-layout" style={[s.card, box(wingsGlance.left, origin, size)]}>
      <Text style={s.caption}>Layout</Text>
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={s.title}>{profile.name}</Text>
      <Pressable testID="controller-connection" accessibilityRole="button"
        accessibilityLabel={connected ? `Computer connected${rtt != null ? `, ${rtt} millisecond round trip` : ''}` : connecting ? 'Connecting to computer' : 'Computer disconnected'}
        accessibilityHint={connected ? undefined : 'Scan your computer’s QR code to connect'} disabled={connected || connecting}
        onPress={onPair}
        onLayout={event => { const target = event.currentTarget; if (typeof target !== 'number') target.measureInWindow((x, y, width, height) => onPillLayout({ x, y, width, height })); }}
        style={({ pressed }) => [s.status, pressed && s.pressed]}>
        <View style={[s.lamp, { backgroundColor: connected ? pad.a : connecting ? pad.y : '#8E8E93' }]} />
        <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} style={s.statusText}>{status}</Text>
      </Pressable>
      {!hasChatControl && <Pressable testID="wings-chat" accessibilityRole="button" accessibilityLabel={chatState === 'listening' ? 'Stop dictation' : 'Chat'} onPress={onChat}
        style={({ pressed }) => [s.chat, chatState === 'listening' && s.chatListening, pressed && s.pressed]}>
        <Text style={s.chatText}>{chatState === 'listening' ? 'Stop' : 'Chat'}</Text>
      </Pressable>}
    </View>
    <View testID="wings-glance-labels" accessible={anyNamed} accessibilityLabel={anyNamed ? `Button labels: ${labels.map(item => `${item.letter}, ${item.named ? item.label : 'not named'}`).join('; ')}` : undefined}
      style={[s.card, box(wingsGlance.right, origin, size)]}>
      <Text style={s.caption}>Your labels</Text>
      {anyNamed ? <View style={s.grid}>
        {labels.map(item => <View key={item.id} style={s.cell}>
          <View style={s.badge}><Text style={[s.letter, { color: item.color }]}>{item.letter}</Text></View>
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={[s.label, !item.named && s.unnamed]}>{item.named ? item.label : '–'}</Text>
        </View>)}
      </View> : <Pressable testID="wings-name-buttons" accessibilityRole="button" onPress={onEditLabels} style={({ pressed }) => [s.hint, pressed && s.pressed]}>
        <Text style={s.hintText}>Name your buttons and their labels show here.</Text>
        <Text style={s.hintAction}>Edit layout</Text>
      </Pressable>}
    </View>
  </>;
}

const s = StyleSheet.create({
  card: { position: 'absolute', padding: 14, gap: 8, borderRadius: 18, borderCurve: 'continuous', backgroundColor: pad.key, borderWidth: 1, borderColor: '#3A3A3C', overflow: 'hidden' },
  caption: { fontFamily: fonts.bodyMedium, fontSize: 12, color: pad.muted },
  title: { fontFamily: fonts.bodyBold, fontSize: 19, color: pad.text },
  status: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 28 },
  lamp: { width: 8, height: 8, borderRadius: 4 },
  statusText: { flexShrink: 1, fontFamily: fonts.bodyBold, fontSize: 13, color: '#E5E5EA' },
  chat: { marginTop: 'auto', minHeight: 44, borderRadius: 12, borderCurve: 'continuous', backgroundColor: pad.accent, alignItems: 'center', justifyContent: 'center' },
  chatListening: { backgroundColor: '#5A3226', borderWidth: 2, borderColor: pad.b },
  chatText: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#FFFFFF' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 12 },
  cell: { width: '50%', flexDirection: 'row', alignItems: 'center', gap: 8, paddingRight: 6 },
  badge: { width: 30, height: 30, borderRadius: 15, backgroundColor: pad.ground, alignItems: 'center', justifyContent: 'center' },
  letter: { fontFamily: fonts.bodyBold, fontSize: 15 },
  label: { flexShrink: 1, fontFamily: fonts.bodyBold, fontSize: 16, color: pad.text },
  unnamed: { color: pad.muted },
  hint: { flex: 1, justifyContent: 'space-between', gap: 8 },
  hintText: { fontFamily: fonts.body, fontSize: 14, lineHeight: 19, color: pad.muted },
  hintAction: { fontFamily: fonts.bodyBold, fontSize: 15, color: pad.ring, minHeight: 44, textAlignVertical: 'center', paddingTop: 12 },
  pressed: { opacity: 0.6 },
});
