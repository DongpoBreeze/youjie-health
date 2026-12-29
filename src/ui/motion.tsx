import React, { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  AccessibilityInfo,
  Animated,
  Easing,
  LayoutAnimation,
  Platform,
  Pressable,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from "react-native";

// Native drivers are unavailable on web; react-native-web falls back to JS timing.
const native = Platform.OS !== "web";
const reducedMotionListeners = new Set<() => void>();
let nativeReducedMotion = false;
let motionMedia: MediaQueryList | undefined;

if (native) {
  const update = (enabled: boolean) => {
    if (nativeReducedMotion === enabled) return;
    nativeReducedMotion = enabled;
    reducedMotionListeners.forEach((listener) => listener());
  };
  let receivedEvent = false;
  // Keep the native snapshot current for imperative calls between screens.
  AccessibilityInfo.addEventListener("reduceMotionChanged", (enabled) => {
    receivedEvent = true;
    update(enabled);
  });
  void AccessibilityInfo.isReduceMotionEnabled()
    .then((enabled) => { if (!receivedEvent) update(enabled); })
    .catch(() => undefined);
}

function reducedMotionMedia() {
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    motionMedia ??= window.matchMedia("(prefers-reduced-motion: reduce)");
  }
  return motionMedia;
}

export function isReducedMotionEnabled(): boolean {
  return native ? nativeReducedMotion : reducedMotionMedia()?.matches ?? false;
}

function subscribeReducedMotion(listener: () => void) {
  if (native) {
    reducedMotionListeners.add(listener);
    return () => { reducedMotionListeners.delete(listener); };
  }
  const media = reducedMotionMedia();
  if (!media) return () => {};
  if (media.addEventListener) {
    media.addEventListener("change", listener);
    return () => media.removeEventListener("change", listener);
  }
  media.addListener(listener);
  return () => media.removeListener(listener);
}

export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReducedMotion, isReducedMotionEnabled, () => false);
}

export const motion = {
  fast: 160,
  base: 240,
  slow: 360,
  stagger: 20,
  ease: Easing.bezier(0.2, 0.8, 0.2, 1),
};

/** Animates the next layout pass (expand/collapse, list insert/remove). */
export function animateLayout(duration = motion.base) {
  if (!native || isReducedMotionEnabled()) return;
  LayoutAnimation.configureNext({
    duration,
    create: { type: "easeInEaseOut", property: "opacity" },
    update: { type: "easeInEaseOut" },
    delete: { type: "easeInEaseOut", property: "opacity" },
  });
}

const revealedKeys = new Set<string>();

/** Fades and lifts on mount. A stable key per block limits the entrance to once per app session. */
export function Reveal({ index = 0, distance = 8, onceKey, style, children }: {
  index?: number;
  distance?: number;
  onceKey?: string;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}) {
  const reduceMotion = useReducedMotion();
  const [value] = useState(() => new Animated.Value(reduceMotion || (onceKey !== undefined && revealedKeys.has(onceKey)) ? 1 : 0));
  const entered = useRef(false);
  const claimedKey = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (reduceMotion || entered.current || (onceKey !== undefined && claimedKey.current !== onceKey && revealedKeys.has(onceKey))) {
      entered.current = true;
      if (onceKey !== undefined) revealedKeys.add(onceKey);
      value.setValue(1);
      return;
    }
    if (onceKey !== undefined) {
      revealedKeys.add(onceKey);
      claimedKey.current = onceKey;
    }
    const animation = Animated.timing(value, {
      toValue: 1,
      duration: 200,
      delay: Math.min(60, Math.max(0, index) * motion.stagger),
      easing: motion.ease,
      useNativeDriver: native,
    });
    animation.start(({ finished }) => { if (finished) entered.current = true; });
    return () => animation.stop();
  }, [index, onceKey, reduceMotion, value]);
  return (
    <Animated.View
      // Fade the card, its contents and its elevation shadow as one group on Android.
      // Per-child alpha exposes the shadow beneath the translucent card surface.
      needsOffscreenAlphaCompositing={Platform.OS === "android"}
      style={[style, {
        opacity: value,
        transform: [{ translateY: value.interpolate({ inputRange: [0, 1], outputRange: [distance, 0] }) }],
      }]}
    >
      {children}
    </Animated.View>
  );
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/** Pressable with a short spring scale on touch, used for cards and primary actions. */
export function PressScale({ style, children, scaleTo = 0.97, ...props }: Omit<PressableProps, "style" | "children"> & {
  style?: StyleProp<ViewStyle>;
  scaleTo?: number;
  children: React.ReactNode;
}) {
  const reduceMotion = useReducedMotion();
  const [scale] = useState(() => new Animated.Value(1));
  useLayoutEffect(() => {
    if (reduceMotion) scale.setValue(1);
    return () => scale.stopAnimation();
  }, [reduceMotion, scale]);
  const to = (toValue: number) => Animated.spring(scale, {
    toValue, useNativeDriver: native, speed: 40, bounciness: toValue === 1 ? 6 : 0,
  }).start();
  return (
    <AnimatedPressable
      {...props}
      onPressIn={(event) => { if (!reduceMotion) to(scaleTo); props.onPressIn?.(event); }}
      onPressOut={(event) => { if (!reduceMotion) to(1); props.onPressOut?.(event); }}
      style={[style, { transform: [{ scale }] }]}
    >
      {children}
    </AnimatedPressable>
  );
}

/** Tweens a JS-driven value towards `target`; starts at `from` so bars and meters grow in on mount. */
export function useTween(target: number, { duration = motion.slow * 2, delay = 0, from = 0 } = {}) {
  const reduceMotion = useReducedMotion();
  const [value] = useState(() => new Animated.Value(reduceMotion ? target : from));
  useLayoutEffect(() => {
    if (reduceMotion) { value.setValue(target); return; }
    const animation = Animated.timing(value, { toValue: target, duration, delay, easing: motion.ease, useNativeDriver: false });
    animation.start();
    return () => animation.stop();
  }, [target, duration, delay, reduceMotion, value]);
  return value;
}

/** Springs a native-driven value to `target` (sliding indicators, toggles). */
export function useSpring(target: number) {
  const reduceMotion = useReducedMotion();
  const [value] = useState(() => new Animated.Value(target));
  useLayoutEffect(() => {
    if (reduceMotion) { value.setValue(target); return; }
    const animation = Animated.spring(value, { toValue: target, useNativeDriver: native, speed: 18, bounciness: 5 });
    animation.start();
    return () => animation.stop();
  }, [target, reduceMotion, value]);
  return value;
}
