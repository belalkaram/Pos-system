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
        sans: ['Cairo', 'sans-serif'],
        cairo: ['Cairo', 'sans-serif'],
      },
      colors: {
        primary: '#FF9F43',
        background: 'var(--color-bg)',
        surface: 'var(--color-surface)',
        cardAccent: 'var(--color-card-accent)',
        secondary: 'var(--color-secondary)',
        textPrimary: 'var(--color-text-primary)',
        accentBlue: '#00CFDE',
        accentGreen: '#28C76F',
      },
      borderRadius: {
        lg: '14px',
        xl: '16px',
        '2xl': '24px',
        '3xl': '28px',
      },
    },
  },
  plugins: [],
};
