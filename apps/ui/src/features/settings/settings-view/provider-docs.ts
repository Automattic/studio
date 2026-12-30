import type { AiProviderId } from '@studio/providers';
import type { DocsLinkKey } from '@studio/common/lib/docs-links';

export const providerDocs: Record< AiProviderId, DocsLinkKey > = {
	wpcom: 'docsWordPressComProvider',
	anthropic: 'docsAnthropicProvider',
	openai: 'docsOpenAiProvider',
	gemini: 'docsGeminiProvider',
	'github-copilot': 'docsGitHubCopilotProvider',
	meta: 'docsMetaProvider',
	xai: 'docsXaiProvider',
	openrouter: 'docsOpenRouterProvider',
	'local-llm': 'docsLocalLlmProvider',
};
