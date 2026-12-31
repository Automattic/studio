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
import { useEffect, useRef, useState, type RefObject } from 'react';
import { errorMessage, toast } from '@/data/app-messages';
import { useSiteApprovalMode } from '@/data/queries/use-site-approvals';
import {
	getSiteConfirmationOption,
	getSiteConfirmationSettingLabel,
} from '@/data/site-confirmations';
import { SettingsSelect } from './rows';
import styles from './style.module.css';
import type { SiteDetails } from '@/data/core';
import type { SiteApprovalMode } from '@studio/providers';

const getOption = ( value: SiteApprovalMode ) => {
	const { label, icon: Icon } = getSiteConfirmationOption( value === 'approve' );
	return {
		value,
		label,
		icon: <Icon />,
		description:
			value === 'approve'
				? __( 'Only asks when the site always wants a person to check.' )
				: __( 'Shows each request in the chat first.' ),
	};
};

/** Whether the user is asked about what a bot that lives on a live site wants to change. */
export function LiveBotConfirmationsDialog( {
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
	const { current, save } = useSiteApprovalMode( site, bot.id );
	const [ chosen, setChosen ] = useState< SiteApprovalMode >();
	const mode = chosen ?? current.data?.mode;
	const closed = useRef( false );
	useEffect( () => {
		closed.current = false;
		return () => {
			closed.current = true;
		};
	}, [] );
	const failure = __( 'Couldn’t save your choice' );
	return (
		<Dialog open onOpenChange={ ( open ) => ! open && onClose() }>
			<DialogContent layout="compact" finalFocus={ returnFocus }>
				<DialogHeader>
					<DialogTitle>{ getSiteConfirmationSettingLabel() }</DialogTitle>
					<DialogDescription>
						{ sprintf(
							/* translators: %s: a bot’s name. */
							__(
								'Choose what happens when you ask %s for a change that needs approval. What other people and automations ask for isn’t affected.'
							),
							bot.name
						) }
					</DialogDescription>
				</DialogHeader>
				{ current.error ? (
					<Alert variant="destructive">
						<AlertTitle>{ __( 'Couldn’t load your choice' ) }</AlertTitle>
						<AlertDescription>{ errorMessage( current.error ) }</AlertDescription>
					</Alert>
				) : mode ? (
					<form
						className={ styles.providerDialogForm }
						onSubmit={ ( event ) => {
							event.preventDefault();
							if ( save.isPending ) return;
							if ( mode === current.data?.mode ) return onClose();
							save
								.mutateAsync( mode )
								.then( () => ! closed.current && onClose() )
								.catch( ( error ) => {
									if ( closed.current )
										toast.error( failure, { description: errorMessage( error ) } );
								} );
						} }
					>
						<SettingsSelect
							label={ getSiteConfirmationSettingLabel() }
							value={ mode }
							disabled={ save.isPending }
							options={ [ getOption( 'ask' ), getOption( 'approve' ) ] }
							onChange={ setChosen }
						/>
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
							<Button
								variant="accent"
								type="submit"
								loadingMode="replace"
								loading={ save.isPending }
							>
								{ __( 'Save' ) }
							</Button>
						</DialogFooter>
					</form>
				) : (
					<p role="status" className={ styles.botAccessLoading }>
						<Spinner />
						{ __( 'Loading your choice…' ) }
					</p>
				) }
			</DialogContent>
		</Dialog>
	);
}
