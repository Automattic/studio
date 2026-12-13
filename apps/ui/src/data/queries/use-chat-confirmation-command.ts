import { useIsMutating } from '@tanstack/react-query';
import { __, sprintf } from '@wordpress/i18n';
import { toast } from '@/data/app-messages';
import { useConnector, type AiSessionSummary } from '@/data/core';
import { useUpdateSessionMetadata } from '@/data/queries/use-sessions';
import { useSiteChatDraft } from '@/data/queries/use-site-chat-draft';
import { useUserPreferences } from '@/data/queries/use-user-preferences';
import { getSiteConfirmationOption } from '@/data/site-confirmations';

export type ChatConfirmationCommand = Pick<
	ReturnType< typeof getSiteConfirmationOption >,
	'icon'
> & {
	label: string;
	run: () => void;
};

export function useChatConfirmationCommand( session?: AiSessionSummary, draftSiteId?: string ) {
	const { capabilities } = useConnector();
	const { data: preferences } = useUserPreferences();
	const { draft, update } = useSiteChatDraft( draftSiteId );
	const mutationKey = [ 'chat-confirmations', session?.id ];
	const { mutateAsync } = useUpdateSessionMetadata( session?.id, mutationKey );
	const pending = useIsMutating( {
		mutationKey,
		exact: true,
	} );
	const saving = !! session && pending > 0;
	const defaultSkip = preferences?.agentAutoMode;
	if (
		! capabilities.sessionConfirmations ||
		defaultSkip === undefined ||
		saving ||
		session?.archived ||
		( ! session && ( ! draftSiteId || draft.pendingPrompt ) )
	) {
		return { saving, command: undefined };
	}

	const skipConfirmations = ! (
		( session ? session.skipConfirmations : draft.skipConfirmations ) ?? defaultSkip
	);
	const { label, icon } = getSiteConfirmationOption( skipConfirmations );
	const command: ChatConfirmationCommand = {
		label: sprintf(
			/* translators: %s: confirmation mode, such as "Ask for approval". */
			__( 'Changes: %s' ),
			label
		),
		icon,
		run: async () => {
			try {
				if ( session ) {
					await mutateAsync( { sessionId: session.id, patch: { skipConfirmations } } );
				} else {
					update( { skipConfirmations } );
				}
				toast.success(
					sprintf(
						/* translators: %s: confirmation mode, such as "Ask for approval". */
						__( 'This chat now uses “%s”' ),
						label
					),
					{ id: `site-confirmations-${ session?.id ?? draftSiteId }` }
				);
			} catch {
				toast.error( __( 'Couldn’t update site confirmations' ), {
					id: `site-confirmations-${ session?.id ?? draftSiteId }`,
				} );
			}
		},
	};
	return {
		saving,
		command,
		enableAutoApproval: session && skipConfirmations ? command.run : undefined,
	};
}
