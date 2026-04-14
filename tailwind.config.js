/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/**/*.{html,ts,tsx}'],

  // Theme is toggled by adding/removing the `dark` class on <html>.
  darkMode: 'class',

  theme: {
    extend: {
      // ── Semantic color tokens ────────────────────────────────────────────
      // All values point at CSS custom properties defined in tokens.css.
      // The `/ <alpha-value>` pattern enables Tailwind opacity modifiers:
      //   bg-accent/50, text-text-secondary/80, etc.
      colors: {
        bg:              'rgb(var(--color-bg)             / <alpha-value>)',
        surface:         'rgb(var(--color-surface)        / <alpha-value>)',
        'surface-raised':'rgb(var(--color-surface-raised) / <alpha-value>)',
        'text-primary':  'rgb(var(--color-text-primary)   / <alpha-value>)',
        'text-secondary':'rgb(var(--color-text-secondary) / <alpha-value>)',
        'text-tertiary': 'rgb(var(--color-text-tertiary)  / <alpha-value>)',
        border:          'rgb(var(--color-border)         / <alpha-value>)',
        'border-strong': 'rgb(var(--color-border-strong)  / <alpha-value>)',
        accent:          'rgb(var(--color-accent)         / <alpha-value>)',
        'accent-hover':  'rgb(var(--color-accent-hover)   / <alpha-value>)',
        'accent-subtle': 'rgb(var(--color-accent-subtle)  / <alpha-value>)',
        'accent-fg':     'rgb(var(--color-accent-fg)      / <alpha-value>)',
        success:         'rgb(var(--color-success)        / <alpha-value>)',
        warning:         'rgb(var(--color-warning)        / <alpha-value>)',
        error:           'rgb(var(--color-error)          / <alpha-value>)',
      },

      // ── Animation tokens ─────────────────────────────────────────────────
      transitionDuration: {
        fast:   'var(--duration-fast)',
        normal: 'var(--duration-normal)',
        slow:   'var(--duration-slow)',
      },
      transitionTimingFunction: {
        spring: 'var(--ease-spring)',
        smooth: 'var(--ease-smooth)',
        out:    'var(--ease-out)',
      },

      // ── Keyframe library ─────────────────────────────────────────────────
      // Durations reference tokens so changing --duration-normal adjusts
      // every animation that uses it.
      keyframes: {
        'card-in': {
          '0%':   { opacity: '0', transform: 'scale(0.96)' },
          '100%': { opacity: '1', transform: 'scale(1)' },
        },
        'fade-in': {
          '0%':   { opacity: '0' },
          '100%': { opacity: '1' },
        },
        'slide-up': {
          '0%':   { opacity: '0', transform: 'translateY(6px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        'slide-in-right': {
          '0%':   { opacity: '0', transform: 'translateX(8px)' },
          '100%': { opacity: '1', transform: 'translateX(0)' },
        },
        'badge-in': {
          '0%':   { opacity: '0', transform: 'translateY(-4px) scale(0.9)' },
          '100%': { opacity: '1', transform: 'translateY(0)   scale(1)' },
        },
        'pulse-soft': {
          '0%, 100%': { opacity: '1' },
          '50%':      { opacity: '0.4' },
        },
      },
      animation: {
        'card-in':        'card-in        var(--duration-normal) var(--ease-spring)',
        'fade-in':        'fade-in        var(--duration-normal) var(--ease-smooth)',
        'slide-up':       'slide-up       var(--duration-normal) var(--ease-spring)',
        'slide-in-right': 'slide-in-right var(--duration-normal) var(--ease-spring)',
        'badge-in':       'badge-in       var(--duration-fast)   var(--ease-spring)',
        'pulse-soft':     'pulse-soft     2s                     var(--ease-smooth) infinite',
      },
    },
  },

  plugins: [],
}
