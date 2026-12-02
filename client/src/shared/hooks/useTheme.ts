import { useCallback, useEffect, useState } from 'react';
import { flushSync } from 'react-dom';

export type Theme = 'dark' | 'light';
export type ThemeTransitionPattern = 'random' | 'radial-grid' | 'diagonal-blinds';

const KEY = 'vps_hub_theme';
const PATTERN_KEY = 'vps_hub_theme_pattern';
const CONCRETE_PATTERNS = ['radial-grid', 'diagonal-blinds'] as const;
const CYCLE_ORDER: ThemeTransitionPattern[] = ['random', 'radial-grid', 'diagonal-blinds'];

const read = (): Theme => {
  try { return localStorage.getItem(KEY) === 'light' ? 'light' : 'dark'; } catch { return 'dark'; }
};

const readPattern = (): ThemeTransitionPattern => {
  try {
    const v = localStorage.getItem(PATTERN_KEY);
    if (v === 'radial-grid' || v === 'diagonal-blinds' || v === 'random') return v;
  } catch { /* private mode */ }
  return 'random';
};

function applyThemeToDom(theme: Theme) {
  const root = document.documentElement;
  root.classList.toggle('light', theme === 'light');
  root.classList.toggle('dark', theme === 'dark');
  try { localStorage.setItem(KEY, theme); } catch { /* private mode */ }
}

/** Theme lives on <html> as a class (index.css keys tokens off html.light). */
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(read);
  const [themePattern, setThemePatternState] = useState<ThemeTransitionPattern>(readPattern);

  useEffect(() => {
    applyThemeToDom(theme);
  }, [theme]);

  const setThemePattern = useCallback((next: ThemeTransitionPattern) => {
    setThemePatternState(next);
    try { localStorage.setItem(PATTERN_KEY, next); } catch { /* private mode */ }
  }, []);

  const cycleThemePattern = useCallback(() => {
    setThemePatternState((cur) => {
      const next = CYCLE_ORDER[(CYCLE_ORDER.indexOf(cur) + 1) % CYCLE_ORDER.length];
      try { localStorage.setItem(PATTERN_KEY, next); } catch { /* private mode */ }
      return next;
    });
  }, []);

  const toggleTheme = useCallback((ev?: { clientX?: number; clientY?: number }) => {
    const next: Theme = theme === 'dark' ? 'light' : 'dark';
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const startVT = (document as Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void> } }).startViewTransition;

    if (reduced || typeof startVT !== 'function') {
      setTheme(next);
      return;
    }

    const activeFx =
      themePattern === 'random'
        ? CONCRETE_PATTERNS[Math.floor(Math.random() * CONCRETE_PATTERNS.length)]
        : themePattern;

    const x = typeof ev?.clientX === 'number' && ev.clientX > 0 ? ev.clientX : window.innerWidth / 2;
    const y = typeof ev?.clientY === 'number' && ev.clientY > 0 ? ev.clientY : window.innerHeight / 2;
    const r = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));

    const root = document.documentElement;
    root.style.setProperty('--tx', `${x}px`);
    root.style.setProperty('--ty', `${y}px`);
    root.style.setProperty('--tr', `${Math.ceil(r)}px`);
    root.dataset.themeFx = activeFx;

    // Brief geometric pattern overlay synced to the View Transition
    const overlay = document.createElement('div');
    overlay.className = 'theme-fx-overlay';
    overlay.dataset.fx = activeFx;
    document.body.appendChild(overlay);

    const transition = startVT.call(document, () => {
      flushSync(() => {
        setTheme(next);
      });
      applyThemeToDom(next);
    });

    transition.finished.finally(() => {
      delete root.dataset.themeFx;
      overlay.remove();
    });
  }, [theme, themePattern]);

  return { theme, toggleTheme, themePattern, setThemePattern, cycleThemePattern };
}
