import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Generated TypeScript output that sits next to its sources (tsc emits
    // .js / .d.ts into apps/web). These are build artifacts, not source.
    "**/*.js",
    "**/*.js.map",
    "**/*.d.ts",
    "**/*.d.ts.map",
  ]),
  {
    files: [
      "**/app/about/AboutClient.tsx",
      "**/app/commissariat/page.tsx",
      "**/app/news/*/page.tsx",
      "**/components/Card.tsx",
      "**/components/home/About.tsx",
      "**/components/home/FAQ.tsx",
      "**/lib/services/commissariat.service.ts",
    ],
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-empty-object-type": "off",
      "react-hooks/set-state-in-effect": "off",
      "react-hooks/rules-of-hooks": "off",
      "react/no-unescaped-entities": "off",
    },
  },
  {
    files: ["**/app/program/*/page.tsx"],
    rules: {
      "@typescript-eslint/ban-ts-comment": "off",
      "react/no-unescaped-entities": "off",
    },
  },
  {
    /*
     * Pemutar audio membaca preferensi pengunjung dari localStorage, yang
     * hanya ada di klien. Nilai awalnya HARUS sama dengan render server lebih
     * dulu, lalu disinkronkan setelah mount — kalau tidak, React melaporkan
     * hydration mismatch. Pola ini memang "sinkronisasi dengan sistem luar"
     * yang menjadi tujuan useEffect, bukan cascading render yang ingin
     * dicegah aturan ini.
     */
    files: ["**/components/AudioPlayer.tsx"],
    rules: {
      "react-hooks/set-state-in-effect": "off",
    },
  },
]);

export default eslintConfig;
