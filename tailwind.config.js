/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          '"Noto Sans SC"',
          '"Source Han Sans SC"',
          '"Source Han Sans CN"',
          '"思源黑体"',
          '"思源黑体 CN"',
          '"Noto Sans CJK SC"',
          '"Microsoft YaHei UI"',
          '"Microsoft YaHei"',
          '"Segoe UI Variable"',
          '"Segoe UI"',
          "system-ui",
          "sans-serif",
        ],
      },
    },
  },
  plugins: [],
};
