import { useMutation } from '@tanstack/react-query';
import { getAccountJourney, completeAccountJourney } from '@/data/account-analytics';
import { useConnector } from '@/data/core';
import {
	PUBLISH_PREVIEW_MUTATION_KEY,
	useSettleSync,
	useSettleFromMutation,
} from '@/data/queries/use-sync-site';
import { getSyncActivityRunId } from '@/data/sync-activity';

type PublishPreviewVariables = {
	siteId: string;
	existingHostname?: string;
	name?: string;
	liveSite?: string;
	allowCopy?: boolean;
};

export function usePublishPreviewSite() {
	const connector = useConnector();
	const settleFromMutation = useSettleFromMutation();
	const recordActivity = useSettleSync();
	return useMutation( {
		mutationKey: PUBLISH_PREVIEW_MUTATION_KEY,
		mutationFn: ( {
			siteId,
			existingHostname,
			name,
			liveSite,
			allowCopy,
		}: PublishPreviewVariables ) =>
			connector.publishPreviewSite(
				siteId,
				existingHostname,
				name,
				...( liveSite !== undefined || allowCopy !== undefined ? [ liveSite ] : [] ),
				...( allowCopy !== undefined ? [ allowCopy ] : [] )
			),
		onMutate: ( { siteId, existingHostname } ) => {
			recordActivity( siteId, {
				kind: 'pending',
				direction: 'preview',
				hostname: existingHostname,
			} );
			return {
				runId: getSyncActivityRunId( siteId ),
				journey:
					getAccountJourney( connector, 'share', siteId ) ??
					getAccountJourney( connector, 'share' ),
			};
		},
		onSuccess: ( _result, { siteId, existingHostname }, context ) => {
			if ( context?.runId === getSyncActivityRunId( siteId ) )
				settleFromMutation( siteId, 'preview' );
			completeAccountJourney( connector, context?.journey, {
				completion_kind: existingHostname ? 'preview_update' : 'preview_create',
			} );
		},
		onError: ( error, { siteId }, context ) => {
			if ( context?.runId === getSyncActivityRunId( siteId ) ) {
				settleFromMutation( siteId, 'preview', error );
			}
		},
	} );
}
