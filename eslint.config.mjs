import parser from '@typescript-eslint/parser'
import tseslint from '@typescript-eslint/eslint-plugin'
import reactHooks from 'eslint-plugin-react-hooks'

export default [
  {
    ignores: [
      'dist/**',
      'dist-web/**',
      'dist-test/**',
      'release/**',
      'node_modules/**',
      'native/ole/out/**',
      'test-results/**',
      '.installer-test/**',
    ],
  },
  {
    files: ['packages/core/src/**/*.{ts,tsx}', 'shells/**/*.{ts,tsx}', 'shared/**/*.ts', 'tests/**/*.ts'],
    languageOptions: {
      parser,
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    plugins: { '@typescript-eslint': tseslint, 'react-hooks': reactHooks },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      'react-hooks/exhaustive-deps': 'error',
    },
  },
]
