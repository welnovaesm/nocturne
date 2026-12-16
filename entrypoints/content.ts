import { observeStylesheets } from '@/utils/stylesheets/inventory';
import { applyTheme, THEME_STYLE_ID, toggleTheme } from '@/utils/theme';

export default defineContentScript({
  // Explicit schemes: in Firefox, `*://` also matches ws/wss.
  matches: ['http://*/*', 'https://*/*'],
  runAt: 'document_start',
  main(ctx) {
    const start = performance.now();
    const readyState = document.readyState;
    const applied = applyTheme();

    const duration = performance.now() - start;
    console.log(
      `[Nocturne] initialized | readyState=${readyState} | themeApplied=${applied} | init=${duration.toFixed(3)}ms | t=${start.toFixed(1)}ms`,
    );

    // Diagnostics and the manual toggle are stripped from production builds.
    if (import.meta.env.DEV) {
      const stopInventory = observeStylesheets(document, entries => {
        const rows = entries.map(({ owner, status, disabled, rules }) => ({
          source: owner.id || owner.localName,
          status,
          disabled,
          ...rules,
        }));
        console.debug('[Nocturne] stylesheet inventory', rows);
      }, THEME_STYLE_ID);
      ctx.onInvalidated(stopInventory);

      // Alt+Shift+N toggles the static theme.
      ctx.addEventListener(
        window,
        'keydown',
        (event) => {
          if (event.altKey && event.shiftKey && event.code === 'KeyN') {
            console.log(`[Nocturne] theme ${toggleTheme() ? 'applied' : 'removed'}`);
          }
        },
        { capture: true },
      );
    }
  },
});
