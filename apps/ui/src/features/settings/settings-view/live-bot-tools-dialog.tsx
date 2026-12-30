import {
	Alert,
	AlertDescription,
	AlertTitle,
	Button,
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	Spinner,
} from '@studio/ds';
import { __, sprintf } from '@wordpress/i18n';
import { useEffect, useRef, type RefObject } from 'react';
import { errorMessage, toast } from '@/data/app-messages';
import { useSiteBotTools } from '@/data/queries/use-site-bot-tools';
import { useBotToolsField } from './bot-tools-field';
import styles from './style.module.css';
import type { SiteDetails } from '@/data/core';

function ToolsForm( {
	policy,
	save,
	onClose,
}: {
	policy: unknown;
	save: ReturnType< typeof useSiteBotTools >[ 'save' ];
	onClose: () => void;
} ) {
	const { field, livePolicy } = useBotToolsField( policy, [], save.isPending, true );
	const closed = useRef( false );
	useEffect( () => {
		closed.current = false;
		return () => {
			closed.current = true;
		};
	}, [] );
	const failure = __( 'Couldn’t save the bot’s tools' );
	return (
		<form
			className={ styles.providerDialogForm }
			onSubmit={ ( event ) => {
				event.preventDefault();
				if ( save.isPending ) return;
				if ( livePolicy === undefined ) return onClose();
				save
					.mutateAsync( livePolicy )
					.then( () => ! closed.current && onClose() )
					.catch( ( error ) => {
						if ( closed.current ) toast.error( failure, { description: errorMessage( error ) } );
					} );
			} }
		>
			{ field }
			{ save.error && (
				<Alert variant="destructive">
					<AlertTitle>{ failure }</AlertTitle>
					<AlertDescription>{ errorMessage( save.error ) }</AlertDescription>
				</Alert>
			) }
			<DialogFooter>
				<Button disabled={ save.isPending } onClick={ onClose }>
					{ __( 'Cancel' ) }
				</Button>
				<Button variant="accent" type="submit" loadingMode="replace" loading={ save.isPending }>
					{ __( 'Save' ) }
				</Button>
			</DialogFooter>
		</form>
	);
}

/** What a bot that lives on a live site may use there. */
export function LiveBotToolsDialog( {
	site,
	bot,
	onClose,
	returnFocus,
}: {
	site: SiteDetails;
	bot: { id: string; name: string };
	onClose: () => void;
	returnFocus: RefObject< HTMLButtonElement | null >;
} ) {
	const { tools, save } = useSiteBotTools( site, bot.id );
	return (
		<Dialog open onOpenChange={ ( open ) => ! open && onClose() }>
			<DialogContent layout="compact" finalFocus={ returnFocus }>
				<DialogHeader>
					<DialogTitle>
						{ sprintf(
							/* translators: %s: a bot’s name. */
							__( 'What %s can use' ),
							bot.name
						) }
					</DialogTitle>
					<DialogDescription>
						{ __( 'This applies to everyone who talks to it.' ) }
					</DialogDescription>
				</DialogHeader>
				{ tools.error ? (
					<Alert variant="destructive">
						<AlertTitle>{ __( 'Couldn’t load the bot’s tools' ) }</AlertTitle>
						<AlertDescription>{ errorMessage( tools.error ) }</AlertDescription>
					</Alert>
				) : tools.data ? (
					<ToolsForm policy={ tools.data.policy } save={ save } onClose={ onClose } />
				) : (
					<p role="status" className={ styles.botAccessLoading }>
						<Spinner />
						{ __( 'Loading tools…' ) }
					</p>
				) }
			</DialogContent>
		</Dialog>
	);
}
