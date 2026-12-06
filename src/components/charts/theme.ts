import { useEffect, useState } from 'react';

// Validated categorical order (adjacent-pair CVD ΔE ≥ 8 in both modes). Assigned by group order, never cycled.
const SERIES_LIGHT = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'];
const SERIES_DARK = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#008300', '#9085e9', '#e66767'];
export const OTHER_LIGHT = '#8a978f';
export const OTHER_DARK = '#6f8076';
export const MAX_SERIES = SERIES_LIGHT.length;

function useDarkMode(): boolean {
  const query = '(prefers-color-scheme: dark)';
  const [dark, setDark] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const mq = matchMedia(query);
    const on = () => setDark(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return dark;
}

/** Hex values for SVG marks, which can't read CSS variables reliably. */
export function useChartTheme() {
  const dark = useDarkMode();
  return dark
    ? { series: SERIES_DARK, other: OTHER_DARK, surface: '#18231d', ink: '#e3ebe5', soft: '#a7b6ac', rule: '#2b3a31', line: '#7cc39d', target: '#e2b062' }
    : { series: SERIES_LIGHT, other: OTHER_LIGHT, surface: '#fbfcfa', ink: '#1e2a24', soft: '#56655c', rule: '#dfe7e1', line: '#2f6b4f', target: '#96600f' };
}
