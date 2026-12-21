import { resolveSessionModelForProvider } from '@studio/agent/protocol/sessions/model';
import { canUsePaidAiModels } from '@studio/common/lib/studio-assistant-quota';
import { Button } from '@studio/ds';
import { createInterpolateElement } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { useLayoutEffect, useRef, useState } from 'react';
import { useConnector } from '@/data/core';
import { useAiSettings } from '@/data/queries/use-ai-settings';
import { useStudioAssistantQuota } from '@/data/queries/use-assistant-quota';
import { useAuthUser } from '@/data/queries/use-auth-user';
import { pinnedModelEffort, useUserPreferences } from '@/data/queries/use-user-preferences';
import { toComposerSendAttachments } from '@/data/use-composer-attachments';
import { Composer, type ComposerHandle, toComposerDraftAttachments } from '@/features/composer';
import type { SitePrompt } from '../pending-preview-chat';
import { PendingTurn } from './conversation';
import { EmptyChatBackground } from './empty-chat-background';
import { SessionFrame } from './session-frame';
import styles from './style.module.css';

export interface StartNotice {
	message: string;
	retrySignIn?: boolean;
}

export function StartComposer( {
	initial,
	resuming = false,
	notice,
	onSend,
}: {
	initial?: SitePrompt;
	resuming?: boolean;
	notice?: StartNotice;
	onSend: ( draft: SitePrompt ) => void;
} ) {
	const connector = useConnector();
	const composer = useRef< ComposerHandle >( null );
	const { data: settings } = useAiSettings();
	const { data: quota } = useStudioAssistantQuota();
	const { data: user } = useAuthUser();
	const { data: preferences } = useUserPreferences();
	const [ model, setModel ] = useState( initial?.model );
	const [ thinking, setThinking ] = useState( initial?.thinking );
	const [ submitted, setSubmitted ] = useState( resuming ? initial : undefined );
	const currentModel =
		model ??
		resolveSessionModelForProvider( [], 'wpcom', {
			canUsePaidModels: canUsePaidAiModels( quota, user?.email ),
			account: settings?.accounts.wpcom,
		} );
	useLayoutEffect( () => {
		if ( initial && ! resuming ) {
			setSubmitted( undefined );
			composer.current?.replaceDraft(
				initial.prompt,
				toComposerSendAttachments( initial.attachments ?? [] )
			);
		}
	}, [ initial, resuming ] );
	const loginAction = notice?.retrySignIn
		? {
				label: __( 'Try again' ),
				onClick: () => {
					if ( composer.current?.getSubmission() ) {
						void composer.current.send();
					} else {
						void connector.authenticate();
					}
				},
		  }
		: undefined;
	return (
		<div className={ styles.start }>
			<SessionFrame
				centered={ ! submitted }
				background={ <EmptyChatBackground visible={ ! submitted } /> }
				composer={
					<div className={ styles.column }>
						{ ! submitted && (
							<h1 className={ styles.startTitle }>{ __( 'What will you make?' ) }</h1>
						) }
						<div className={ styles.composerColumn } inert={ !! submitted }>
							<Composer
								ref={ composer }
								autoFocus={ ! submitted }
								fallbackNotice={
									notice && ! submitted
										? { message: notice.message, role: 'alert', action: loginAction }
										: undefined
								}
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
								onSend={ async ( prompt, options ) => {
									const draft = {
										prompt,
										attachments: toComposerDraftAttachments( options ?? {} ),
										model,
										thinking,
									};
									setSubmitted( draft );
									onSend( draft );
								} }
							/>
						</div>
					</div>
				}
			>
				{ submitted && (
					<div data-chat-transcript className={ styles.startTranscript }>
						<PendingTurn
							prompt={ submitted.prompt }
							{ ...toComposerSendAttachments( submitted.attachments ?? [] ) }
						/>
					</div>
				) }
			</SessionFrame>
			{ ! submitted && (
				<Button
					className={ styles.poweredBy }
					variant="ghost"
					render={ <a href="https://wordpress.com/" target="_blank" rel="noopener noreferrer" /> }
					nativeButton={ false }
					role="link"
				>
					{ createInterpolateElement(
						/* translators: <logo/> is the WordPress.com wordmark. */
						__( 'Powered by <logo/>' ),
						{
							logo: <span className={ styles.wordmark } role="img" aria-label="WordPress.com" />,
						}
					) }
				</Button>
			) }
		</div>
	);
}
