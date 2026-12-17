import { resolveSessionModelForProvider } from '@studio/agent/protocol/sessions/model';
import { canUsePaidAiModels } from '@studio/common/lib/studio-assistant-quota';
import { __ } from '@wordpress/i18n';
import { useLayoutEffect, useRef, useState } from 'react';
import { useAiSettings } from '@/data/queries/use-ai-settings';
import { useStudioAssistantQuota } from '@/data/queries/use-assistant-quota';
import { useAuthUser } from '@/data/queries/use-auth-user';
import { pinnedModelEffort, useUserPreferences } from '@/data/queries/use-user-preferences';
import {
	toComposerSendAttachments,
	type ComposerAttachment,
} from '@/data/use-composer-attachments';
import { Composer } from './composer';
import { toComposerDraftAttachments } from './composer-submission';
import styles from './style.module.css';
import type { ComposerHandle } from './use-composer-handle';
import type { AiModelId } from '@/data/core';
import type { ThinkingSetting } from '@studio/agent/protocol/thinking';

export interface SitePrompt {
	prompt: string;
	attachments?: ComposerAttachment[];
	model?: AiModelId;
	thinking?: ThinkingSetting;
}

export function StartComposer( {
	initial,
	error,
	onSend,
}: {
	initial?: SitePrompt;
	error?: string;
	onSend: ( draft: SitePrompt ) => void;
} ) {
	const composer = useRef< ComposerHandle >( null );
	const { data: settings } = useAiSettings();
	const { data: quota } = useStudioAssistantQuota();
	const { data: user } = useAuthUser();
	const { data: preferences } = useUserPreferences();
	const [ model, setModel ] = useState( initial?.model );
	const [ thinking, setThinking ] = useState( initial?.thinking );
	const [ message, setMessage ] = useState( error );
	const currentModel =
		model ??
		resolveSessionModelForProvider( [], 'wpcom', {
			canUsePaidModels: canUsePaidAiModels( quota, user?.email ),
			account: settings?.accounts.wpcom,
		} );
	useLayoutEffect( () => {
		if ( initial ) {
			composer.current?.replaceDraft(
				initial.prompt,
				toComposerSendAttachments( initial.attachments ?? [] )
			);
		}
	}, [ initial ] );
	return (
		<div className={ styles.start }>
			<h1 className={ styles.startTitle }>{ __( 'What would you like to build?' ) }</h1>
			<Composer
				ref={ composer }
				autoFocus
				environment="live"
				provider="wpcom"
				model={ currentModel }
				onModelChange={ ( picked ) => {
					setModel( picked );
					setThinking( undefined );
				} }
				thinking={ thinking ?? pinnedModelEffort( preferences, 'wpcom', currentModel ) }
				onThinkingChange={ setThinking }
				busy={ false }
				onInterrupt={ async () => {} }
				fallbackNotice={
					message ? { message, onDismiss: () => setMessage( undefined ) } : undefined
				}
				onSend={ async ( prompt, options ) => {
					onSend( {
						prompt,
						attachments: toComposerDraftAttachments( options ?? {} ),
						model,
						thinking,
					} );
				} }
			/>
		</div>
	);
}
