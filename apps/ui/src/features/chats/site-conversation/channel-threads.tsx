import {
	ActionList,
	Alert,
	AlertDescription,
	Button,
	Dialog,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from '@studio/ds';
import { MessageSquareIcon } from 'lucide-react';
import { useNavigate } from '@tanstack/react-router';
import { __, _n, sprintf } from '@wordpress/i18n';
import { errorMessage } from '@/data/app-messages';
import { useChannelThreads } from '@/data/queries/use-site-conversations';
import type { SiteDetails } from '@/data/core';
import type { SiteChannelThread } from '@studio/providers';
import type { RefObject } from 'react';

function threadDetails( { messageCount, updatedAt }: SiteChannelThread ) {
	const parts = [];
	if ( messageCount !== undefined ) {
		parts.push( sprintf( _n( '%d message', '%d messages', messageCount ), messageCount ) );
	}
	const activity = Date.parse( updatedAt ?? '' );
	if ( Number.isFinite( activity ) ) {
		parts.push(
			new Intl.DateTimeFormat( undefined, { dateStyle: 'medium', timeStyle: 'short' } ).format(
				activity
			)
		);
	}
	return parts.join( ' · ' );
}

export function ChannelThreads( {
	site,
	channelId,
	onClose,
	returnFocus,
}: {
	site: SiteDetails;
	channelId: string;
	onClose: () => void;
	returnFocus: RefObject< HTMLButtonElement | null >;
} ) {
	const query = useChannelThreads( site, channelId );
	const navigate = useNavigate();
	const threads = [
		...new Map(
			query.data?.pages.flatMap( ( page ) =>
				page.threads.map( ( thread ) => [ thread.id, thread ] as const )
			)
		).values(),
	];
	return (
		<Dialog
			open
			onOpenChange={ ( open ) => {
				if ( ! open ) onClose();
			} }
		>
			<DialogContent layout="compact" finalFocus={ returnFocus }>
				<DialogHeader>
					<DialogTitle>{ __( 'Threads' ) }</DialogTitle>
				</DialogHeader>
				{ query.isPending ? <p role="status">{ __( 'Loading threads…' ) }</p> : null }
				{ threads.length ? (
					<ActionList.Root aria-label={ __( 'Channel threads' ) }>
						{ threads.map( ( thread ) => (
							<ActionList.Item
								key={ thread.id }
								icon={ <MessageSquareIcon /> }
								label={ thread.title || __( 'Untitled thread' ) }
								description={ [ threadDetails( thread ), thread.joined && __( 'Joined' ) ]
									.filter( Boolean )
									.join( ' · ' ) }
								onClick={ () => {
									onClose();
									void navigate( {
										to: '/sites/$siteId/conversations/$conversationId',
										params: { siteId: site.id, conversationId: thread.id },
									} );
								} }
							/>
						) ) }
					</ActionList.Root>
				) : query.isSuccess ? (
					<p>{ __( 'No threads yet.' ) }</p>
				) : null }
				{ query.isError && (
					<Alert variant="destructive">
						<AlertDescription>{ errorMessage( query.error ) }</AlertDescription>
					</Alert>
				) }
				{ ( query.isError || query.hasNextPage ) && (
					<DialogFooter>
						<Button
							loading={ query.isFetching }
							onClick={ () =>
								query.hasNextPage ? void query.fetchNextPage() : void query.refetch()
							}
						>
							{ query.isError ? __( 'Retry' ) : __( 'Load more' ) }
						</Button>
					</DialogFooter>
				) }
			</DialogContent>
		</Dialog>
	);
}
