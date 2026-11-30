/** @type {import('tailwindcss').Config} */
// Darkroom palette: slate is the warm-dark neutral scale (950 = ground, 100 = text);
// blue is the single amber accent, kept for cited frames, citation marks, focus, follow-ups and Send.
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        slate: {
          50: '#f4f0e8',
          100: '#e9e4da',
          200: '#ddd7cb',
          300: '#c9c2b5',
          400: '#a39b8e',
          500: '#8f887c',
          600: '#5e584f',
          700: '#2e2b26',
          800: '#26231f',
          900: '#1d1b18',
          950: '#141311',
        },
        blue: {
          300: '#eab062',
          400: '#e09a3a',
          500: '#e09a3a',
          600: '#e09a3a',
        },
      },
    },
  },
  plugins: [],
}
