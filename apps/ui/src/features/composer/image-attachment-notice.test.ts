import { describe, expect, it } from 'vitest';
import { aiSettings } from '@/test/fake-connector';
import { getImageAttachmentNoticeCopy, IMAGE_ATTACHMENT_DOCS_URL } from './image-attachment-notice';
import type { AiModelId } from '@studio/providers';

const unlocked = () => false;
const lockedPaid = ( id: AiModelId ) => id === 'balanced' || id === 'strong';

describe( 'getImageAttachmentNoticeCopy', () => {
	it( 'names Balanced and Strong and the first credit purchase when Fast is locked out', () => {
		expect(
			getImageAttachmentNoticeCopy( {
				settings: aiSettings( 'wpcom', [ 'wpcom' ] ),
				provider: 'wpcom',
				modelId: 'fast',
				isModelLocked: lockedPaid,
			} )
		).toEqual( {
			message: 'Fast needs Balanced or Strong',
			recovery: 'credits',
		} );
	} );

	it( 'names the unlocked WordPress.com models that can read images', () => {
		expect(
			getImageAttachmentNoticeCopy( {
				settings: aiSettings( 'wpcom', [ 'wpcom' ] ),
				provider: 'wpcom',
				modelId: 'fast',
				isModelLocked: unlocked,
			} )
		).toEqual( {
			message: 'Use Balanced or Strong',
			recovery: 'models',
		} );
	} );

	it( 'names another offered model that can read images', () => {
		const settings = aiSettings( 'local-llm', [ 'local-llm' ] );
		settings.accounts[ 'local-llm' ] = {
			connected: true,
			method: 'server',
			models: [
				{ id: 'local-llm/qwen3:0.6b', label: 'qwen3:0.6b', supportsImages: false },
				{ id: 'local-llm/gemma3:4b', label: 'gemma3:4b', supportsImages: true },
			],
		};
		expect(
			getImageAttachmentNoticeCopy( {
				settings,
				provider: 'local-llm',
				modelId: 'local-llm/qwen3:0.6b',
				isModelLocked: unlocked,
			} )
		).toEqual( {
			message: 'Use gemma3:4b',
			recovery: 'models',
		} );
	} );

	it( 'points to the docs when no offered model can read images', () => {
		const settings = aiSettings( 'local-llm', [ 'local-llm' ] );
		settings.accounts[ 'local-llm' ] = {
			connected: true,
			method: 'server',
			models: [ { id: 'local-llm/qwen3:0.6b', label: 'qwen3:0.6b', supportsImages: false } ],
		};
		expect(
			getImageAttachmentNoticeCopy( {
				settings,
				provider: 'local-llm',
				modelId: 'local-llm/qwen3:0.6b',
				isModelLocked: unlocked,
			} )
		).toEqual( {
			message: 'qwen3:0.6b can’t read images',
			recovery: 'docs',
		} );
		expect( IMAGE_ATTACHMENT_DOCS_URL ).toBe(
			'https://wordpress.studio/docs/studio-code/choosing-an-ai-model-tier-in-studio-code/'
		);
	} );
} );
