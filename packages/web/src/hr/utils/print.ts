// Copied from HR2 utils/print.ts.
/**
 * Print utility: injects a dynamic @page style before printing,
 * then cleans it up after the print dialog closes.
 */

type PageSize = 'A3' | 'A4';
type Orientation = 'portrait' | 'landscape';

interface PrintLayout {
  size: PageSize;
  orientation: Orientation;
}

const STYLE_ID = 'dynamic-print-page-style';

function injectPageStyle(layout: PrintLayout) {
  removePageStyle(); // ensure no duplicate
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `@page { size: ${layout.size} ${layout.orientation}; margin: 10mm; }`;
  document.head.appendChild(style);
  return style;
}

function removePageStyle() {
  const existing = document.getElementById(STYLE_ID);
  if (existing) existing.remove();
}

/**
 * Call instead of window.print().
 * Dynamically sets the page size/orientation for the print job,
 * then restores the default after printing.
 */
export function printWithLayout(layout: PrintLayout) {
  const style = injectPageStyle(layout);
  const clean = () => {
    style.remove(); // clean only this print job's style
    window.removeEventListener('afterprint', clean);
  };
  window.addEventListener('afterprint', clean, { once: true });
  try {
    window.print();
  } catch (error) {
    clean();
    throw error;
  }
}

/** Convenience: A3 landscape */
export const printA3Landscape = () => printWithLayout({ size: 'A3', orientation: 'landscape' });

/** Convenience: A4 portrait */
export const printA4Portrait = () => printWithLayout({ size: 'A4', orientation: 'portrait' });
