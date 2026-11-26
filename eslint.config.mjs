import nextCoreWebVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

const eslintConfig = [
  ...nextCoreWebVitals,
  ...nextTypescript,
  {
    ignores: [
      ".next/**",
      "next-env.d.ts",
      "node_modules/**",
      ".venv/**",
      "data/**",
      "pipeline/**",
      "tests/**",
    ],
  },
];

export default eslintConfig;
