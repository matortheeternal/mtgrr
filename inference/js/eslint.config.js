import stylistic from '@stylistic/eslint-plugin';
import globals from 'globals';
import agent from './lint/plugin.js';

export default [
    { linterOptions: { reportUnusedDisableDirectives: 'error' } },
    { ignores: ['node_modules/'] },
    {
        files: ['**/*.js'],
        languageOptions: {
            ecmaVersion: 'latest',
            sourceType: 'module',
            globals: globals.node
        },
        plugins: { '@stylistic': stylistic, agent },
        rules: {
            'no-undef': 'error',
            'no-redeclare': 'error',
            'no-dupe-class-members': 'error',
            'no-constant-condition': 'warn',
            'array-callback-return': 'error',
            'no-async-promise-executor': 'error',
            'no-cond-assign': 'error',
            'no-const-assign': 'error',
            'no-dupe-keys': 'error',
            'no-empty-pattern': 'error',
            'no-fallthrough': 'warn',
            'no-inner-declarations': 'warn',
            'no-loss-of-precision': 'warn',
            'no-promise-executor-return': 'error',
            'no-self-compare': 'error',
            'no-unreachable': 'error',
            'no-unsafe-optional-chaining': 'warn',
            'no-unused-private-class-members': 'warn',
            'no-unused-vars': ['warn', { args: 'none' }],
            'no-useless-assignment': 'warn',
            'use-isnan': 'error',
            'curly': ['error', 'multi-or-nest', 'consistent'],
            'eqeqeq': ['error', 'always'],
            'no-var': 'error',
            'prefer-const': 'warn',
            'object-shorthand': ['warn', 'always'],
            'no-nested-ternary': 'error',
            'max-len': ['warn', { code: 90 }],
            'max-lines': ['warn', { max: 300, skipBlankLines: true, skipComments: true }],
            'no-restricted-syntax': [
                'error',
                { selector: 'IfStatement[alternate]', message: 'Avoid else branches.' },
                { selector: 'SwitchStatement', message: 'Do not use switch.' }
            ],
            'agent/regex-at-module-scope': 'error',
            'agent/jsdoc-syntax': 'error',
            'agent/complexity': ['warn', 8],
            'max-depth': ['warn', 2],
            '@stylistic/semi': ['error', 'always'],
            '@stylistic/quotes': ['error', 'single', { allowTemplateLiterals: 'always' }],
            '@stylistic/indent': ['error', 4, {
                CallExpression: { arguments: 'first' },
                ArrayExpression: 'first'
            }],
            '@stylistic/brace-style': ['error', '1tbs', { allowSingleLine: true }],
            '@stylistic/operator-linebreak': ['warn', 'before']
        }
    },
    {
        files: ['src/**/*.test.js', 'src/testing/**/*.js'],
        rules: { 'agent/regex-at-module-scope': 'off', 'max-lines': 'off' }
    }
];
