export const NEXUS_MONACO_DARK_THEME = 'nexus-dark';
export const NEXUS_MONACO_FONT = "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace";

let themeRegistered = false;

/**
 * Registers the NexusControl obsidian Monaco theme (#09090B / #111114 / #27272A / #06B6D4)
 * Safe to pass directly to Monaco <Editor beforeMount={registerNexusMonacoTheme} />.
 */
export function registerNexusMonacoTheme(monaco) {
  if (!monaco || themeRegistered) return;
  try {
    monaco.editor.defineTheme(NEXUS_MONACO_DARK_THEME, {
      base: 'vs-dark',
      inherit: true,
      rules: [],
      colors: {
        'editor.background': '#09090B',
        'editor.foreground': '#F4F4F5',
        'editorGutter.background': '#111114',
        'editorLineNumber.foreground': '#52525B',
        'editorLineNumber.activeForeground': '#A1A1AA',
        'editor.lineHighlightBackground': '#18181B',
        'editorCursor.foreground': '#06B6D4',
        'editor.selectionBackground': '#06B6D440',
        'editor.inactiveSelectionBackground': '#06B6D420',
        'editorWidget.background': '#111114',
        'editorWidget.border': '#27272A',
        'editorIndentGuide.background': '#27272A',
        'scrollbarSlider.background': '#27272A99',
        'scrollbarSlider.hoverBackground': '#3F3F46CC'
      }
    });
    themeRegistered = true;
  } catch {
    // Ignore if Monaco instance does not expose defineTheme yet
  }
}
