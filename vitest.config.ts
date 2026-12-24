import { defineConfig } from 'vitest/config';

export default defineConfig( {
	test: {
		projects: [
			'./apps/cli/vitest.config.ts',
			'./apps/live/vitest.config.ts',
			'./apps/local/vitest.config.ts',
			'./apps/mcp-ui/vitest.config.ts',
			'./apps/studio/vitest.config.ts',
			'./apps/ui/vitest.config.ts',
			'./packages/agent/vitest.config.ts',
			'./packages/blueprints/vitest.config.ts',
			'./packages/common/vitest.config.ts',
			'./packages/design-md/vitest.config.ts',
			'./packages/designer/vitest.config.ts',
			'./packages/blocks-engine/vitest.config.ts',
			'./packages/ds/vitest.config.ts',
			'./packages/providers/vitest.config.ts',
			'./packages/snapshots/vitest.config.ts',
			'./scripts/vitest.config.ts',
			'./tools/capture-harness/vitest.config.ts',
			'./tools/eslint-plugin-studio/vitest.config.ts',
		],
	},
} );
