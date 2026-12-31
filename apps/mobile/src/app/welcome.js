import { useCallback, useRef, useState, useSyncExternalStore } from 'react';
import { Platform, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { xboxProfile } from '@tapping/controller';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, Eyebrow, Wordmark, colors, fonts, pad, scheme, ui } from '../ui/design';
import { purchases } from '../purchases/store';
import { E2E_RESET_ENABLED } from '../features';
import { familyAvailable } from '../purchases/core';
import { useSetup } from '../use-setup';

/** Room for the longer headline line on one line, in points at the default text size. */
const HEADLINE_WIDTH = 372;

export default function WelcomeScreen() {
  const { state, save, error } = useSetup();
  const { freeAccess } = useSyncExternalStore(purchases.subscribe, purchases.snapshot);
  const { width, height, fontScale } = useWindowDimensions();
  const landscape = width > height;
  const insets = useSafeAreaInsets();
  // The drawn controller fills most of the width in portrait. In landscape it takes what the headline leaves beside it.
  const beside = width - insets.left - insets.right - 48 - HEADLINE_WIDTH * Math.max(1, fontScale) - 24;
  const art = landscape ? Math.min(height * 0.95, width * 0.45, beside) : Math.min(width - 32, height * 0.42);
  const [busy, setBusy] = useState(false);
  const headline = useRef(/** @type {any} */ (null));
  const drawing = useRef(/** @type {any} */ (null));
  // Test builds only: says whether the headline sits clear of the drawing, from their real on-screen frames.
  const [fit, setFit] = useState('');
  const measure = useCallback(() => {
    if (!E2E_RESET_ENABLED) return;
    headline.current?.measureInWindow((hx, _hy, hw) => {
      if (!drawing.current) return setFit('no-art');
      drawing.current.measureInWindow((ax, _ay, aw) => setFit(hx + hw <= ax + 0.5 && ax + aw <= width ? 'clear' : 'overlap'));
    });
  }, [width]);
  async function begin(path) {
    if (busy) return;
    setBusy(true);
    if (await save({ welcomeSeen: true })) router.replace(path);
    else setBusy(false);
  }
  const footnote = `Mac · Windows · Linux${landscape ? '  ·  ' : '\n'}${freeAccess ? 'The controller is free' : `Check pairing before choosing a plan${familyAvailable(Platform.OS) ? ' · family plans' : ''}`}`;
  const copy = <View style={{ gap: 12 }}>
    <Eyebrow>For games on your computer</Eyebrow>
    <Text accessibilityRole="header" testID="welcome-headline" ref={headline} onLayout={measure} style={[ui.title, { fontSize: landscape ? 34 : 34, lineHeight: 40 }]}>{'Eyes on the game.\nThumbs on your phone.'}</Text>
    <Text style={[ui.body, { maxWidth: 420 }]}>A full gamepad on your phone, laid out the way your hands like it. Your game keeps running on your computer.</Text>
    {!!error && <Text accessibilityRole="alert" style={ui.error}>{error}</Text>}
  </View>;
  const actions = <View style={{ gap: 12, ...(landscape ? { flexDirection: 'row', alignItems: 'center' } : {}) }}>
    <Button disabled={!state.loaded || busy} onPress={() => begin('/connect')} testID="welcome-start">Check my setup</Button>
    {!freeAccess && <Button secondary disabled={!state.loaded || busy} onPress={() => begin('/pro?restore=1')} testID="welcome-restore">I already have a plan</Button>}
  </View>;
  return <SafeAreaProvider><SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
    <StatusBar style={scheme === 'light' ? 'dark' : 'light'} />
    {landscape ? <ScrollView removeClippedSubviews={false} alwaysBounceVertical={false} contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 24, paddingVertical: 12 }}>
      <Wordmark size={26} />
      <View style={{ flexGrow: 1, flexDirection: 'row', alignItems: 'center', gap: 24, paddingBottom: 12 }}>
        <View style={{ flex: 1 }}>{copy}</View>
        {art >= 120 && <MiniPad width={art} frame={drawing} onLayout={measure} />}
      </View>
      {actions}
      <Text style={[ui.small, { marginTop: 8 }]}>{footnote}</Text>
      {E2E_RESET_ENABLED && !!fit && <Text accessible testID={`welcome-fit-${fit}`} style={{ height: 1, fontSize: 1 }}>{`welcome-fit-${fit}`}</Text>}
    </ScrollView> : <View style={{ flex: 1, paddingHorizontal: 20, paddingBottom: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 }}>
        <Wordmark size={24} />
        {!freeAccess && <Pressable accessibilityRole="button" onPress={() => begin('/pro?restore=1')} style={{ minHeight: 44, justifyContent: 'center' }}><Text style={{ fontFamily: fonts.bodyMedium, fontSize: 15, color: colors.link }}>Restore</Text></Pressable>}
      </View>
      <View style={{ alignSelf: 'center', marginTop: 12, marginBottom: 24 }}><MiniPad width={art} /></View>
      {copy}
      <View style={{ flex: 1 }} />
      <View style={{ gap: 8 }}>
        <Button disabled={!state.loaded || busy} onPress={() => begin('/connect')} testID="welcome-start">Check my setup</Button>
        {!freeAccess && <Button secondary disabled={!state.loaded || busy} onPress={() => begin('/pro?restore=1')} testID="welcome-restore">I already have a plan</Button>}
      </View>
      <Text style={[ui.small, { textAlign: 'center', marginTop: 12 }]}>{footnote}</Text>
    </View>}
  </SafeAreaView></SafeAreaProvider>;
}

/** A drawing of the default Xbox layout, scaled to fit. */
function MiniPad({ width, frame = /** @type {any} */ (undefined), onLayout = /** @type {any} */ (undefined) }) {
  const height = Math.round(width * 0.46);
  return <View ref={frame} onLayout={onLayout} accessible testID="welcome-art" accessibilityRole="image" accessibilityLabel="Thumble controller in the default Xbox layout" style={{ width, height, borderRadius: 22, borderCurve: 'continuous', backgroundColor: pad.ground, overflow: 'hidden' }}>
    {xboxProfile.controls.map(control => {
      const { x, y, width: w, height: h } = control.frame;
      const box = { left: x * width, top: y * height, width: w * width, height: h * height };
      const d = Math.min(box.width, box.height);
      const stick = control.type === 'stick', wide = control.type === 'trigger' || control.id === 'lb' || control.id === 'rb';
      return <View key={control.id} style={{ position: 'absolute', ...box, alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: wide ? box.width : d, height: wide ? box.height : d, borderRadius: wide ? 6 : d / 2, backgroundColor: control.id === 'a' ? pad.accent : pad.key, alignItems: 'center', justifyContent: 'center' }}>
          {stick && <View style={{ width: d * 0.48, height: d * 0.48, borderRadius: d, backgroundColor: pad.cap }} />}
        </View>
      </View>;
    })}
  </View>;
}
