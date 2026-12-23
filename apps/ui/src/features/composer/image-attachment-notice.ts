import { getAiModels, type AiModel, type AiModelId, type ProviderId } from '@studio/providers';
import { __, sprintf } from '@wordpress/i18n';
import type { AiSettings } from '@studio/common/lib/ai-settings';

export const IMAGE_ATTACHMENT_DOCS_URL =
	'https://wordpress.studio/docs/studio-code/choosing-an-ai-model-tier-in-studio-code/';

export type ImageAttachmentRecovery = 'credits' | 'models' | 'docs';

export type ImageAttachmentNoticeCopy = {
	message: string;
	recovery: ImageAttachmentRecovery;
};

function joinNames( names: string[] ): string {
	if ( names.length === 1 ) {
		return names[ 0 ];
	}
	if ( names.length === 2 ) {
		return sprintf(
			/* translators: 1: first model name, 2: second model name. */
			__( '%1$s or %2$s' ),
			names[ 0 ],
			names[ 1 ]
		);
	}
	const last = names[ names.length - 1 ];
	const rest = names.slice( 0, -1 ).join( ', ' );
	return sprintf(
		/* translators: 1: comma-separated model names, 2: last model name. */
		__( '%1$s, or %2$s' ),
		rest,
		last
	);
}

function offeredModels( settings: AiSettings | undefined, provider: ProviderId ) {
	const account = settings?.accounts[ provider ];
	if ( ! account?.connected ) {
		return [];
	}
	return getAiModels( provider, account );
}

function modelName( models: readonly AiModel< AiModelId >[], modelId: string ) {
	return models.find( ( model ) => model.id === modelId )?.label() ?? __( 'This model' );
}

function readableModels(
	models: readonly AiModel< AiModelId >[],
	modelId: string
): AiModel< AiModelId >[] {
	return models.filter( ( model ) => model.id !== modelId && model.supportsImages !== false );
}

// Composer notices are a single line, so name at most three models that can
// read the attachment and leave the rest to the model picker.
function listedNames( models: readonly AiModel< AiModelId >[] ): string[] {
	return models.slice( 0, 3 ).map( ( model ) => model.label() );
}

/**
 * Copy for the composer notice when the current model cannot read image
 * attachments. Names the models that can. When those models need a first AI
 * credit purchase, the composer offers Add credits.
 */
export function getImageAttachmentNoticeCopy( {
	settings,
	provider,
	modelId,
	isModelLocked,
}: {
	settings: AiSettings | undefined;
	provider: ProviderId;
	modelId: string;
	isModelLocked: ( id: AiModelId ) => boolean;
} ): ImageAttachmentNoticeCopy {
	const models = offeredModels( settings, provider );
	const current = modelName( models, modelId );
	const readable = readableModels( models, modelId );
	const unlocked = readable.filter( ( model ) => ! isModelLocked( model.id ) );
	const locked = readable.filter( ( model ) => isModelLocked( model.id ) );

	if ( unlocked.length ) {
		return {
			message: sprintf(
				/* translators: %s: models that can read images. */
				__( 'Use %s' ),
				joinNames( listedNames( unlocked ) )
			),
			recovery: 'models',
		};
	}

	if ( locked.length ) {
		return {
			message: sprintf(
				/* translators: 1: current model name, 2: models that can read images. */
				__( '%1$s needs %2$s' ),
				current,
				joinNames( listedNames( locked ) )
			),
			recovery: 'credits',
		};
	}

	return {
		message: sprintf(
			/* translators: %s: current model name. */
			__( '%s can’t read images' ),
			current
		),
		recovery: 'docs',
	};
}
