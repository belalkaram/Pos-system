/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: [
    './index.html',
    './App.tsx',
    './index.tsx',
    './components/**/*.{ts,tsx}',
    './pages/**/*.{ts,tsx}',
    './features/**/*.{ts,tsx}',
    './context/**/*.{ts,tsx}',
    './services/**/*.{ts,tsx}',
    './utils/**/*.{ts,tsx}',
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['var(--font-ui)'],
        cairo: ['var(--font-ui)'],
      },
      colors: {
        primary: 'rgb(var(--o-primary-rgb) / <alpha-value>)',
        background: 'var(--color-bg)',
        surface: 'var(--color-surface)',
        cardAccent: 'var(--color-card-accent)',
        secondary: 'var(--color-secondary)',
        textPrimary: 'var(--color-text-primary)',
        accentBlue: '#17a2b8',
        accentGreen: '#28a745',
      },
      textColor: {
        primary: 'rgb(var(--o-primary-text-rgb) / <alpha-value>)',
      },
      borderRadius: {
        lg: '4px',
        xl: '4px',
        '2xl': '6px',
        '3xl': '6px',
      },
    },
  },
  plugins: [],
};
