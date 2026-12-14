/** @type { import("eslint").Linter.Config } */
module.exports = {
	root: true,
	extends: [
		'eslint:recommended',
		'plugin:@typescript-eslint/recommended',
		'plugin:svelte/recommended',
		'prettier'
	],
	parser: '@typescript-eslint/parser',
	plugins: ['@typescript-eslint'],
	parserOptions: {
		sourceType: 'module',
		ecmaVersion: 2020,
		extraFileExtensions: ['.svelte']
	},
	env: {
		browser: true,
		es2020: true,
		node: true
	},
	rules: {
		// Allow intentionally unused bindings to be marked with a leading underscore,
		// e.g. `{#each Array(n) as _, i}` or `(_event) => ...`.
		'@typescript-eslint/no-unused-vars': [
			'error',
			{ argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }
		]
	},
	overrides: [
		{
			// TypeScript already reports undefined identifiers, and no-undef does not know
			// about type-only globals such as NodeJS or ScrollBehavior.
			files: ['*.ts', '*.svelte'],
			rules: { 'no-undef': 'off' }
		},
		{
			files: ['*.svelte'],
			parser: 'svelte-eslint-parser',
			parserOptions: {
				parser: '@typescript-eslint/parser'
			}
		}
	]
};
