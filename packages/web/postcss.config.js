import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';

/**
 * Scopes HR2's stylesheets (src/hr/styles/*.css: Tailwind base/utilities, HR2 index.css and theme.css) under `.hr2`,
 * the wrapper of the HR pages, so HR2's look comes over unchanged without leaking into the rest of NB Workbench.
 * `:root`, `html` and `body` become `.hr2` itself; everything else is prefixed with `.hr2 `.
 */
const SCOPE = '.hr2';
const scopeSelector = (selector) => {
  const s = selector.trim();
  if (!s || s.startsWith(SCOPE)) return s;
  if (/^(:root|html|body|:host)$/.test(s)) return SCOPE;
  const root = s.match(/^(:root|html|body)((?:::?[\w-]+(?:\([^)]*\))?)+)$/);
  if (root) return SCOPE + root[2];
  const descendant = s.match(/^(?::root|html|body)\s+(.*)$/);
  if (descendant) return `${SCOPE} ${descendant[1]}`;
  return `${SCOPE} ${s}`;
};

const scopeHr2 = () => ({
  postcssPlugin: 'scope-hr2',
  Once(root, { result }) {
    const file = (result.opts.from || '').replace(/\\/g, '/');
    if (!file.includes('/src/hr/styles/')) return;
    root.walkRules((rule) => {
      let parent = rule.parent;
      while (parent && parent.type !== 'root') {
        if (parent.type === 'atrule' && /keyframes$/i.test(parent.name)) return;
        parent = parent.parent;
      }
      rule.selectors = [...new Set(rule.selectors.map(scopeSelector))];
    });
  },
});
scopeHr2.postcss = true;

export default { plugins: [tailwindcss(), scopeHr2(), autoprefixer()] };
