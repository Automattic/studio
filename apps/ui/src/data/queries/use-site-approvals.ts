import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { __ } from '@wordpress/i18n';
import { toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { SITE_CONVERSATIONS_QUERY_KEY } from './user-scoped-query-keys';
import type { SiteConversation, SiteDetails } from '@/data/core';
import type {
	SiteApproval,
	SiteApprovalException,
	SiteApprovalModes,
	SiteApprovalTool,
} from '@studio/providers';

const REFRESH_MS = 30_000;

/** What bots in an open conversation on a live site wait for someone to approve. */
export function useSiteApprovals(
	site: SiteDetails | undefined,
	conversation: SiteConversation | undefined
) {
	const connector = useConnector();
	const remote = site?.liveRemote;
	const { data } = useQuery( {
		// Bots say what they ask for, so a new message is when to look.
		queryKey: [
			...SITE_CONVERSATIONS_QUERY_KEY,
			site?.id,
			'approvals',
			conversation?.id,
			conversation?.messages.length,
		],
		queryFn: async () =>
			( await connector.runSitesAction( remote!.provider, 'approvals', {
				site: String( remote!.site.id ),
				conversation: conversation!.id,
			} ) ) as SiteApproval[],
		enabled: !! remote && !! conversation,
		// A site that can't list them is asked again with the next message.
		refetchInterval: ( { state } ) => ( state.status === 'error' ? false : REFRESH_MS ),
		placeholderData: keepPreviousData,
		retry: false,
		meta: { persist: false },
	} );
	return data;
}

/** Approves or declines a request, then optionally saves a personal approval choice. */
export function useResolveSiteApproval(
	site: SiteDetails,
	{ onError }: { onError: ( error: Error ) => void }
) {
	const connector = useConnector();
	const queryClient = useQueryClient();
	const remote = site.liveRemote!;
	return useMutation( {
		mutationFn: async ( input: {
			approval: string;
			decision: 'accepted' | 'rejected';
			agent?: string;
			tool?: string;
		} ) =>
			( await connector.runSitesAction( remote.provider, 'resolveApproval', {
				site: String( remote.site.id ),
				...input,
			} ) ) as { success: true; choiceError?: string },
		onSuccess: ( { choiceError }, { agent } ) => {
			if ( choiceError ) {
				toast.error( __( 'Couldn’t save your choice' ), { description: choiceError } );
			} else if ( agent ) {
				return queryClient.invalidateQueries( {
					queryKey: [ ...SITE_CONVERSATIONS_QUERY_KEY, site.id, 'approvalMode', agent ],
				} );
			}
		},
		onError,
		onSettled: () =>
			Promise.all(
				[ 'approvals', 'conversation' ].map( ( kind ) =>
					queryClient.invalidateQueries( {
						queryKey: [ ...SITE_CONVERSATIONS_QUERY_KEY, site.id, kind ],
					} )
				)
			),
	} );
}

export const isSameException = ( a: SiteApprovalException, b: SiteApprovalException ) =>
	a.person === b.person && a.tool === b.tool;

/** Whether the user is asked about what a bot on a live site wants to change, and how to choose that. */
export function useSiteApprovalMode( { id, liveRemote }: SiteDetails, agent: string ) {
	const connector = useConnector();
	const run = async (
		action: 'approvalMode' | 'setApprovalMode' | 'approvalTools',
		input: Record< string, string > = {}
	) =>
		( await connector.runSitesAction( liveRemote!.provider, action, {
			site: String( liveRemote!.site.id ),
			agent,
			...input,
		} ) ) as unknown;
	const setMode = async ( input: Record< string, string > ) =>
		( ( await run( 'setApprovalMode', input ) ) as SiteApprovalModes ).mode;
	const queryClient = useQueryClient();
	const queryKey = [ ...SITE_CONVERSATIONS_QUERY_KEY, id, 'approvalMode', agent ];
	const current = useQuery( {
		queryKey,
		queryFn: async () => ( await run( 'approvalMode' ) ) as SiteApprovalModes,
		gcTime: 0,
		refetchOnWindowFocus: false,
		retry: false,
		meta: { persist: false },
	} );
	const tools = useQuery( {
		queryKey: [ ...SITE_CONVERSATIONS_QUERY_KEY, id, 'approvalTools', agent ],
		queryFn: async () => ( await run( 'approvalTools' ) ) as SiteApprovalTool[],
		enabled: !! current.data?.exceptions,
		gcTime: 0,
		refetchOnWindowFocus: false,
		retry: false,
		meta: { persist: false },
	} );
	// Each saved part counts at once, so another try only repeats what failed.
	const save = useMutation( {
		mutationFn: async (
			changes: Partial< Pick< SiteApprovalModes, 'mode' | 'everyone' | 'exceptions' > >
		) => {
			const saved = queryClient.getQueryData< SiteApprovalModes >( queryKey )?.exceptions ?? [];
			const wanted = changes.exceptions ?? saved;
			const target = ( { person, tool }: SiteApprovalException ) => ( {
				scope: 'agent',
				...( person && { person } ),
				...( tool && { tool } ),
			} );
			const keep = ( update: ( exceptions: SiteApprovalException[] ) => SiteApprovalException[] ) =>
				queryClient.setQueryData< SiteApprovalModes >(
					queryKey,
					( previous ) =>
						previous && { ...previous, exceptions: update( previous.exceptions ?? [] ) }
				);
			// What makes the bot ask goes first, so it never approves more than before or after.
			const added = wanted
				.filter(
					( exception ) =>
						! saved.some(
							( other ) => isSameException( other, exception ) && other.mode === exception.mode
						)
				)
				.sort( ( a, b ) => Number( a.mode === 'approve' ) - Number( b.mode === 'approve' ) );
			for ( const exception of added ) {
				await setMode( { ...target( exception ), mode: exception.mode } );
				keep( ( exceptions ) => [
					...exceptions.filter( ( other ) => ! isSameException( other, exception ) ),
					exception,
				] );
			}
			if ( changes.everyone !== undefined ) {
				const mode = await setMode( { mode: changes.everyone, scope: 'agent' } );
				queryClient.setQueryData< SiteApprovalModes >( queryKey, ( previous ) => {
					if ( ! previous ) return previous;
					return previous.source === 'person'
						? { ...previous, everyone: mode }
						: { ...previous, mode, source: 'agent', everyone: mode };
				} );
			}
			for ( const exception of saved ) {
				if ( wanted.some( ( other ) => isSameException( other, exception ) ) ) continue;
				await setMode( { ...target( exception ), mode: 'default' } );
				keep( ( exceptions ) =>
					exceptions.filter( ( other ) => ! isSameException( other, exception ) )
				);
			}
			if ( changes.mode !== undefined ) {
				const mode = await setMode( { mode: changes.mode } );
				queryClient.setQueryData< SiteApprovalModes >(
					queryKey,
					( previous ) => previous && { ...previous, mode, source: 'person' }
				);
			}
		},
	} );
	return { current, tools, save };
}
