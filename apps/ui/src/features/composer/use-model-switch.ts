import { isStudioCustomEntryOfType } from '@studio/agent/protocol/sessions/entry-types';
import type { ThinkingSetting } from '@studio/agent/protocol/thinking';
import { toStoredProviderId, type ProviderId } from '@studio/providers';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useRef, useState } from 'react';
import { pinnedModelEffort, useUserPreferences } from '@/data/queries/use-user-preferences';
import { toast } from '@/data/app-messages';
import { __ } from '@wordpress/i18n';
import { useConnector } from '@/data/core';
import {
	createModelChangeEntry,
	openNewSession,
	primeSessionQueryData,
	SESSIONS_QUERY_KEY,
} from '@/data/queries/use-sessions';
import { saveComposerDraft } from '@/features/composer/draft-store';
import type { AiModelId, AiSessionSummary, LoadedAiSession, SessionEntry } from '@/data/core';
import type { ComposerAttachment } from '@/data/use-composer-attachments';

// Optimistic mirror of the `studio.session_context` entry the backend appends
// for a provider switch, so the picker updates before the write lands.
function createSessionContextEntry(
	provider: ProviderId,
	model: AiModelId,
	thinking?: ThinkingSetting
): SessionEntry {
	return {
		type: 'custom',
		id: Math.random().toString( 36 ).slice( 2, 10 ),
		parentId: null,
		timestamp: new Date().toISOString(),
		customType: 'studio.session_context',
		data: { provider: toStoredProviderId( provider ), model, ...( thinking && { thinking } ) },
	} as unknown as SessionEntry;
}

interface ModelSwitchOptions {
	model: AiModelId;
	sessionId?: string;
	entries?: SessionEntry[];
	sessionProvider: ProviderId;
	ownerSiteId?: string;
	onSwitchSession?: ( sessionId: string ) => void;
	onModelChange?: ( model: AiModelId, provider: ProviderId ) => void;
	isModelLocked: ( id: AiModelId ) => boolean;
	// The draft carried over to a fresh session.
	text: string;
	attachments: ComposerAttachment[];
	reply?: import('@studio/agent/protocol/reply-reference').ReplyReference;
}

export function useModelSwitch( {
	model,
	sessionId,
	entries,
	sessionProvider,
	ownerSiteId,
	onSwitchSession,
	onModelChange,
	isModelLocked,
	text,
	attachments,
	reply,
}: ModelSwitchOptions ) {
	const connector = useConnector();
	const queryClient = useQueryClient();
	const { data: preferences } = useUserPreferences();

	// Cross-family swap state: the picked model (and provider, for a provider
	// switch) waits here while the confirmation dialog is open; nothing is
	// persisted until the user confirms.
	const [ pendingFamilyChange, setPendingFamilyChange ] = useState< {
		model: AiModelId;
		provider: ProviderId;
		session?: AiSessionSummary;
	} | null >( null );
	const dismissed = useRef( false );
	const [ familySwitchInFlight, setFamilySwitchInFlight ] = useState( false );

	// Show the entry right away, then write it; refetch on write fail so the
	// transcript falls back to what actually landed.
	const appendEntryOptimistically = useCallback(
		( entry: SessionEntry, write: ( id: string ) => Promise< void > ) => {
			if ( ! sessionId ) {
				return;
			}
			const queryKey = [ ...SESSIONS_QUERY_KEY, sessionId ];
			queryClient.setQueryData< LoadedAiSession >( queryKey, ( prev ) =>
				prev ? { ...prev, entries: [ ...( prev.entries ?? [] ), entry ] } : prev
			);
			void write( sessionId ).catch( () => {
				void queryClient.invalidateQueries( { queryKey } );
			} );
		},
		[ queryClient, sessionId ]
	);

	const applySameFamilyModel = useCallback(
		( picked: AiModelId ) => {
			appendEntryOptimistically( createModelChangeEntry( picked ), ( id ) =>
				connector.setSessionModel( id, picked )
			);
		},
		[ appendEntryOptimistically, connector ]
	);

	const sessionHasTurns = useMemo(
		() =>
			( entries ?? [] ).some( ( entry ) =>
				isStudioCustomEntryOfType( entry, 'studio.user_prompt' )
			),
		[ entries ]
	);

	// Pin this conversation to a provider and one of its models in the same
	// entry. Moving the conversation to another model goes through the
	// fresh-session confirmation.
	const handleProviderChange = useCallback(
		( picked: ProviderId, nextModel: AiModelId ) => {
			if ( model !== nextModel && onSwitchSession && sessionHasTurns ) {
				setPendingFamilyChange( { model: nextModel, provider: picked } );
				return;
			}
			// The recorded effort is keyed by model ID, which can be shared by two providers.
			const thinking =
				pinnedModelEffort( preferences, picked, nextModel ) ??
				( model === nextModel ? 'default' : undefined );
			appendEntryOptimistically( createSessionContextEntry( picked, nextModel, thinking ), ( id ) =>
				connector.setSessionProvider( id, picked, nextModel, thinking )
			);
		},
		[ appendEntryOptimistically, connector, model, onSwitchSession, preferences, sessionHasTurns ]
	);

	const changeModel = useCallback(
		( provider: ProviderId, picked: AiModelId ) => {
			if ( ( picked === model && provider === sessionProvider ) || isModelLocked( picked ) ) {
				return;
			}
			if ( onModelChange ) {
				onModelChange( picked, provider );
				return;
			}
			if ( provider !== sessionProvider ) {
				handleProviderChange( provider, picked );
				return;
			}
			applySameFamilyModel( picked );
		},
		[
			applySameFamilyModel,
			handleProviderChange,
			isModelLocked,
			model,
			onModelChange,
			sessionProvider,
		]
	);

	const cancelFamilyChange = useCallback( () => {
		dismissed.current = true;
		setPendingFamilyChange( null );
	}, [] );

	const confirmFamilyChange = useCallback( async () => {
		if ( ! pendingFamilyChange || ! onSwitchSession ) {
			return;
		}
		const { model: pickedModel, provider: pickedProvider } = pendingFamilyChange;
		dismissed.current = false;
		setFamilySwitchInFlight( true );
		try {
			const session =
				pendingFamilyChange.session ??
				( await openNewSession( { connector, queryClient }, ownerSiteId ) );
			if ( ! pendingFamilyChange.session ) {
				setPendingFamilyChange( ( current ) =>
					current === pendingFamilyChange ? { ...current, session } : current
				);
			}
			await connector.setSessionProvider( session.id, pickedProvider, pickedModel );
			const effort = pinnedModelEffort( preferences, pickedProvider, pickedModel );
			if ( effort ) {
				await connector.setSessionThinking( session.id, pickedModel, effort );
				queryClient.setQueryData(
					[ ...SESSIONS_QUERY_KEY, session.id ],
					await connector.getSession( session.id )
				);
			} else {
				primeSessionQueryData( queryClient, session, [
					createSessionContextEntry( pickedProvider, pickedModel ),
				] );
			}
			saveComposerDraft( session.id, { text, attachments, reply } );
			if ( ! dismissed.current ) {
				setPendingFamilyChange( null );
				onSwitchSession( session.id );
			} else {
				toast.success( __( 'New chat ready' ), {
					action: { label: __( 'Open chat' ), onClick: () => onSwitchSession( session.id ) },
					durationMs: 0,
				} );
			}
		} catch {
			toast.error( __( 'Couldn’t start a new chat' ) );
		} finally {
			setFamilySwitchInFlight( false );
		}
	}, [
		attachments,
		reply,
		connector,
		onSwitchSession,
		ownerSiteId,
		preferences,
		pendingFamilyChange,
		queryClient,
		text,
	] );

	return {
		changeModel,
		pendingModel: pendingFamilyChange?.model ?? null,
		familySwitchInFlight,
		cancelFamilyChange,
		confirmFamilyChange,
	};
}
