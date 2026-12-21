import importBoundaries from './rules/import-boundaries.js';
import noModuleLevelTranslations from './rules/no-module-level-translations.js';
import noPrimitiveOverrides from './rules/no-primitive-overrides.js';
import requireButtonIconPosition from './rules/require-button-icon-position.js';
import useThemeTokens from './rules/use-theme-tokens.js';

export default {
	rules: {
		'import-boundaries': importBoundaries,
		'no-module-level-translations': noModuleLevelTranslations,
		'no-primitive-overrides': noPrimitiveOverrides,
		'require-button-icon-position': requireButtonIconPosition,
		'use-theme-tokens': useThemeTokens,
	},
};
