/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      colors: {
        canvas: 'var(--bg-canvas)',
        surface: 'var(--bg-surface)',
        muted: 'var(--bg-muted)',
        subtle: 'var(--border-subtle)',
        accent: {
          primary: 'var(--accent-primary)',
          success: 'var(--accent-success)',
        },
        dark: {
          950: '#09090B',
          900: '#111114',
          850: '#18181B',
          800: '#27272A',
          700: '#3F3F46',
        }
      }
    },
  },
  plugins: [],
}
