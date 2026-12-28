'use client';

import { useState, useEffect, useCallback } from 'react';

type ColorMode = 'light' | 'dark';

const STORAGE_KEY = 'color-mode';

/**
 * Persists the user's color mode preference to localStorage and keeps
 * document.documentElement in sync with the current mode class.
 *
 * The root layout injects a beforeInteractive script that reads the same
 * STORAGE_KEY and applies the class before first paint, preventing flash.
 */
export function useColorMode(): [ColorMode, (mode: ColorMode) => void] {
  // Default to 'dark' to match the theme-init script's default. The real
  // value gets reconciled in the mount effect below by reading the
  // classList that the theme-init script already applied before hydration.
  const [colorMode, setColorModeState] = useState<ColorMode>('dark');
  // Track whether the user has actively changed the mode in THIS session.
  // We don't write to localStorage on first sync (theme-init owns that
  // decision); we only write when the user explicitly toggles.
  const [hasUserChanged, setHasUserChanged] = useState(false);

  // On mount, reconcile state with whatever the theme-init script chose.
  useEffect(() => {
    const initial: ColorMode = document.documentElement.classList.contains('light')
      ? 'light'
      : 'dark';
    setColorModeState(initial);
  }, []);

  // Sync to DOM whenever mode changes. Write to localStorage ONLY when the
  // user has actively changed the mode — never on the initial reconcile.
  useEffect(() => {
    document.documentElement.classList.toggle('dark', colorMode === 'dark');
    document.documentElement.classList.toggle('light', colorMode !== 'dark');
    if (!hasUserChanged) return;
    try {
      localStorage.setItem(STORAGE_KEY, colorMode);
    } catch {
      // Ignore write failures (private browsing, etc.)
    }
  }, [colorMode, hasUserChanged]);

  const setColorMode = useCallback((mode: ColorMode) => {
    setHasUserChanged(true);
    setColorModeState(mode);
  }, []);

  return [colorMode, setColorMode];
}
