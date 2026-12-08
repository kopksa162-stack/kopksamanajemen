import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'node_modules/**/*', 'android/**/*', 'gas/**/*', 'frontend/**/*'],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];
