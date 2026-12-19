import {
	AI_PROVIDER_IDS,
	findAiModel,
	getAiModels,
	getConnectMethod,
	getProvider,
	getProviderAccountLabel,
} from '@studio/providers';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { __, sprintf } from '@wordpress/i18n';
import { useCallback, useRef, useState } from 'react';
import { toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { ACCOUNT_SITES_QUERY_KEY } from '@/data/queries/user-scoped-query-keys';
import type { AiSettings } from '@studio/common/lib/ai-settings';
import type { AiProviderId, CatalogModel, PendingConnect, ProviderId } from '@studio/providers';

// The WordPress.com account is the sign-in, so auth changes refresh it too.
export const AI_SETTINGS_QUERY_KEY = [ 'ai-settings' ] as const;

export function useAiSettings() {
	const connector = useConnector();
	return useQuery( {
		queryKey: AI_SETTINGS_QUERY_KEY,
		queryFn: () => connector.getAiSettings(),
		// Read each launch: a saved copy may come from a build with other providers.
		meta: { persist: false },
	} );
}

export function modelSupportsImages(
	settings: AiSettings | undefined,
	provider: ProviderId,
	model: string
) {
	const account = settings?.accounts[ provider ];
	// Before sign-in the account's model is still unknown.
	if ( ! account?.connected ) return;
	return (
		getAiModels( provider, account ).find( ( { id } ) => id === model ) ??
		findAiModel( model )?.model
	)?.supportsImages;
}

// Whether a provider that serves AI models is connected.
export function hasConnectedProvider( settings: AiSettings | undefined ): boolean {
	return AI_PROVIDER_IDS.some( ( id ) => settings?.accounts[ id ].connected );
}

// Whether more than one connected provider serves chat or image models, so there is a default to choose.
export function hasAiProviderChoice( settings: AiSettings | undefined ): boolean {
	if ( ! settings ) return false;
	const providers = new Set< AiProviderId >( settings.imageProviders );
	for ( const id of AI_PROVIDER_IDS ) {
		const account = settings.accounts[ id ];
		if ( account?.connected && getAiModels( id, account ).length > 0 ) providers.add( id );
	}
	return providers.size > 1;
}

// The sites of the account a provider was connected to are no longer the ones it has.
function setProviderSettings(
	queryClient: ReturnType< typeof useQueryClient >,
	provider: ProviderId,
	settings: AiSettings
) {
	queryClient.setQueryData< AiSettings >( AI_SETTINGS_QUERY_KEY, settings );
	queryClient.removeQueries( { queryKey: [ ...ACCOUNT_SITES_QUERY_KEY, provider ] } );
	void queryClient.invalidateQueries( {
		queryKey: [ ...AI_SETTINGS_QUERY_KEY, provider, 'catalog' ],
	} );
}

export function useSetAiProvider() {
	const connector = useConnector();
	const queryClient = useQueryClient();
	return useMutation( {
		mutationFn: ( provider: AiProviderId ) => connector.setAiProvider( provider ),
		onSuccess: ( settings ) => {
			queryClient.setQueryData< AiSettings >( AI_SETTINGS_QUERY_KEY, settings );
		},
	} );
}

// The catalog a connected provider's models are picked from (`Provider.ai.catalog`).
export function useProviderCatalog( provider: ProviderId, { enabled = true } = {} ) {
	const connector = useConnector();
	return useQuery( {
		queryKey: [ ...AI_SETTINGS_QUERY_KEY, provider, 'catalog' ],
		queryFn: () => connector.listProviderModels( provider ),
		enabled,
		staleTime: 10 * 60 * 1000,
		meta: { persist: false },
	} );
}

export function useSelectProviderModels( provider: ProviderId ) {
	const connector = useConnector();
	const queryClient = useQueryClient();
	return useMutation( {
		mutationFn: ( models: CatalogModel[] ) => connector.selectProviderModels( provider, models ),
		// One save at a time, so the last pick is the one that stays.
		scope: { id: `select-models-${ provider }` },
		onSuccess: ( settings ) => {
			queryClient.setQueryData< AiSettings >( AI_SETTINGS_QUERY_KEY, settings );
		},
	} );
}

export function useSetImageProvider() {
	const connector = useConnector();
	const queryClient = useQueryClient();
	return useMutation( {
		mutationFn: ( provider: AiProviderId | null ) => connector.setImageProvider( provider ),
		onSuccess: ( settings ) => {
			queryClient.setQueryData< AiSettings >( AI_SETTINGS_QUERY_KEY, settings );
		},
	} );
}

export function useDisconnectProvider( provider: ProviderId ) {
	const connector = useConnector();
	const queryClient = useQueryClient();
	return useMutation( {
		mutationFn: () => connector.disconnectProvider( provider ),
		onSuccess: ( settings ) => setProviderSettings( queryClient, provider, settings ),
	} );
}

// Connects the provider with `method`: a form's values, or a sign-in on the provider's site, which
// makes the browser handoff available as `pending` and resolves once they sign in.
export function useConnectProvider(
	provider: ProviderId,
	{ openBrowser = true, waitForBrowser = false } = {}
) {
	const connector = useConnector();
	const queryClient = useQueryClient();
	const [ pending, setPending ] = useState< PendingConnect | null >( null );
	type Attempt = { started?: PendingConnect; proceed?: ( opened: boolean ) => void };
	const active = useRef< Attempt | null >( null );
	const confirmBrowserOpened = () => active.current?.proceed?.( true );
	const cancel = useCallback( () => {
		const attemptId = active.current?.started?.handoff.attemptId;
		active.current?.proceed?.( false );
		active.current = null;
		setPending( null );
		if ( attemptId ) {
			void connector.cancelProviderConnect?.( provider, attemptId ).catch( () => {} );
		}
	}, [ connector, provider ] );
	const mutation = useMutation( {
		mutationFn: async ( {
			method,
			input = {},
		}: {
			method: string;
			input?: Record< string, string >;
		} ) => {
			if ( getConnectMethod( provider, method ).kind === 'form' ) {
				// Connecting with a form takes over from a sign-in left waiting on the browser.
				cancel();
				return connector.connectProvider( provider, method, input );
			}
			cancel();
			const attempt: Attempt = {};
			active.current = attempt;
			const started = await connector.startProviderConnect( provider, method );
			if ( active.current !== attempt ) {
				if ( started.handoff.attemptId )
					await connector.cancelProviderConnect?.( provider, started.handoff.attemptId );
				throw new Error( 'Sign-in was cancelled.' );
			}
			attempt.started = started;
			setPending( started );
			try {
				if ( openBrowser ) {
					try {
						await connector.openExternalUrl( started.url );
					} catch ( error ) {
						if ( active.current === attempt ) cancel();
						throw error;
					}
				}
				if ( waitForBrowser ) {
					const opened = await new Promise< boolean >( ( resolve ) => {
						attempt.proceed = resolve;
					} );
					if ( ! opened ) throw new Error( 'Sign-in was cancelled.' );
				}
				if ( active.current !== attempt ) throw new Error( 'Sign-in was cancelled.' );
				const settings = await connector.connectProvider( provider, method, started.handoff );
				if ( active.current !== attempt ) throw new Error( 'Sign-in was cancelled.' );
				return settings;
			} finally {
				// Signing in again started another attempt, which owns `pending` now.
				if ( active.current === attempt ) active.current = null;
				setPending( ( current ) => ( current === started ? null : current ) );
			}
		},
		onSuccess: ( settings ) => {
			setProviderSettings( queryClient, provider, settings );
			const descriptor = getProvider( provider );
			if ( descriptor.ai && settings.accounts[ provider ].connected ) {
				toast.success(
					sprintf(
						__( 'Connected to %s' ),
						getProviderAccountLabel( provider, settings.accounts[ provider ] )
					),
					{
						id: `provider-connected-${ provider }`,
						icon: { provider, method: settings.accounts[ provider ].method },
						durationMs: 0,
					}
				);
			}
		},
	} );
	return { ...mutation, pending, cancel, confirmBrowserOpened };
}

export function useSpacefastConnection( onSuccess: () => void ) {
	const connection = useConnectProvider( 'spacefast', { openBrowser: false } );
	const start = () => {
		if ( ! connection.isPending ) {
			connection.mutate( { method: getConnectMethod( 'spacefast' ).id }, { onSuccess } );
		}
	};
	return { ...connection, start };
}
