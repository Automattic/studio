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
import { useNavigate } from '@tanstack/react-router';
import { __ } from '@wordpress/i18n';
import { useId, type ComponentProps, type RefObject } from 'react';
import { errorMessage } from '@/data/app-messages';
import { useChannelThreads } from '@/data/queries/use-site-conversations';
import { ThreadDetails } from '../threads/thread-details';
import threadStyles from '../threads/style.module.css';
import type { SiteDetails } from '@/data/core';

export function ChannelThreads( {
	site,
	channelId,
	findAuthor,
	onClose,
	returnFocus,
}: {
	site: SiteDetails;
	channelId: string;
	findAuthor: ComponentProps< typeof ThreadDetails >[ 'findAuthor' ];
	onClose: () => void;
	returnFocus: RefObject< HTMLButtonElement | null >;
} ) {
	const query = useChannelThreads( site, channelId );
	const navigate = useNavigate();
	const listId = useId();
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
						{ threads.map( ( thread, index ) => {
							const descriptionId = `${ listId }-${ index }`;
							return (
								<Button
									key={ thread.id }
									variant="ghost"
									className={ threadStyles.threadListItem }
									aria-label={ thread.title || __( 'Untitled thread' ) }
									aria-describedby={ `${ descriptionId }-count ${ descriptionId }-activity ${ descriptionId }-joined` }
									onClick={ () => {
										onClose();
										void navigate( {
											to: '/sites/$siteId/conversations/$conversationId',
											params: { siteId: site.id, conversationId: thread.id },
										} );
									} }
								>
									<ThreadDetails
										thread={ thread }
										descriptionId={ descriptionId }
										joined={ thread.joined }
										findAuthor={ findAuthor }
									/>
								</Button>
							);
						} ) }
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
