// Light / dark mode. "Auto" follows the page host's data-theme (when embedded)
// and then the system setting. Every era theme and series accent has both looks.
import React, { createContext, useContext, useEffect, useState } from 'react';

export type ThemePref = 'auto' | 'light' | 'dark';
const KEY = 'scss-theme';

function readPref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'auto';
  } catch {
    return 'auto';
  }
}

function systemMode(): 'light' | 'dark' {
  const host = document.documentElement.getAttribute('data-theme');
  if (host === 'dark' || host === 'light') return host;
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

const Ctx = createContext<{ pref: ThemePref; mode: 'light' | 'dark'; setPref: (p: ThemePref) => void }>({ pref: 'auto', mode: 'light', setPref: () => {} });

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [pref, setPrefState] = useState<ThemePref>(readPref);
  const [sys, setSys] = useState<'light' | 'dark'>(systemMode);
  useEffect(() => {
    const update = () => setSys(systemMode());
    let mq: MediaQueryList | null = null;
    try {
      mq = window.matchMedia('(prefers-color-scheme: dark)');
      mq.addEventListener?.('change', update);
    } catch {
      /* no media queries */
    }
    const mo = new MutationObserver(update);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => {
      mq?.removeEventListener?.('change', update);
      mo.disconnect();
    };
  }, []);
  const mode = pref === 'auto' ? sys : pref;
  useEffect(() => {
    document.documentElement.style.colorScheme = mode;
    document.documentElement.classList.toggle('root-dark', mode === 'dark');
  }, [mode]);
  const setPref = (p: ThemePref) => {
    setPrefState(p);
    try {
      localStorage.setItem(KEY, p);
    } catch {
      /* storage unavailable: keep for this visit */
    }
  };
  return <Ctx.Provider value={{ pref, mode, setPref }}>{children}</Ctx.Provider>;
}

export const useTheme = () => useContext(Ctx);

const NEXT: Record<ThemePref, ThemePref> = { auto: 'light', light: 'dark', dark: 'auto' };
const LABEL: Record<ThemePref, string> = { auto: 'Auto', light: 'Light', dark: 'Dark' };

export function ThemeButton() {
  const { pref, mode, setPref } = useTheme();
  return (
    <button className="btn small ghost themebtn" onClick={() => setPref(NEXT[pref])} title={`Theme: ${LABEL[pref]}${pref === 'auto' ? ` (${mode})` : ''}. Select to change.`} aria-label={`Theme ${LABEL[pref]}, showing ${mode}. Change theme`}>
      <span aria-hidden>{mode === 'dark' ? '☾' : '☀'}</span> {LABEL[pref]}
    </button>
  );
}
