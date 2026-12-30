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
	Field,
	FieldDescription,
	FieldGroup,
	FieldLabel,
	Spinner,
} from '@studio/ds';
import { __, sprintf } from '@wordpress/i18n';
import { useEffect, useId, useRef, useState, type RefObject } from 'react';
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

const getOption = ( value: SiteApprovalMode, everyone: boolean ) => {
	const { label, icon: Icon } = getSiteConfirmationOption( value === 'approve' );
	return {
		value,
		label: everyone && value === 'approve' ? __( 'Approve for them' ) : label,
		icon: <Icon />,
		description:
			value === 'approve'
				? __( 'Only asks when the site always wants a person to check.' )
				: __( 'Shows each request in the chat first.' ),
	};
};

function ApprovalModeField( {
	value,
	everyone = false,
	description,
	disabled,
	onChange,
}: {
	value: SiteApprovalMode;
	everyone?: boolean;
	description?: string;
	disabled: boolean;
	onChange: ( mode: SiteApprovalMode ) => void;
} ) {
	const id = useId();
	const helpId = description ? `${ id }-help` : undefined;
	return (
		<Field>
			<FieldLabel htmlFor={ id }>
				{ everyone ? __( 'For everyone else' ) : __( 'For you' ) }
			</FieldLabel>
			<SettingsSelect
				id={ id }
				aria-describedby={ helpId }
				value={ value }
				disabled={ disabled }
				options={ [ getOption( 'ask', everyone ), getOption( 'approve', everyone ) ] }
				onChange={ onChange }
			/>
			{ description && <FieldDescription id={ helpId }>{ description }</FieldDescription> }
		</Field>
	);
}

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
	const [ chosenEveryone, setChosenEveryone ] = useState< SiteApprovalMode >();
	const canManage = current.data?.everyone !== undefined;
	const everyone = canManage ? chosenEveryone ?? current.data?.everyone : undefined;
	const follows = current.data?.source === 'agent';
	const mode = chosen ?? ( follows ? everyone : undefined ) ?? current.data?.mode;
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
							canManage
								? /* translators: %s: a bot’s name. */
								  __(
										'Choose what happens when someone asks %s for a change that needs approval. What automations and other bots ask for isn’t affected.'
								  )
								: /* translators: %s: a bot’s name. */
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
							// An explicit personal edit still matters if a saved bot setting now matches it.
							const everyoneChanged = everyone !== current.data?.everyone;
							// Without a choice of their own, the bot's new setting would count for them too.
							const personalChanged =
								( chosen !== undefined && ( chosen !== current.data?.mode || follows ) ) ||
								( everyoneChanged && current.data?.source === 'default' );
							if ( ! personalChanged && ! everyoneChanged ) return onClose();
							// Kept for another try, once the bot's setting is saved.
							if ( personalChanged ) setChosen( mode );
							save
								.mutateAsync( {
									mode: personalChanged ? mode : undefined,
									everyone: everyoneChanged ? everyone : undefined,
								} )
								.then( () => ! closed.current && onClose() )
								.catch( ( error ) => {
									if ( closed.current )
										toast.error( failure, { description: errorMessage( error ) } );
								} );
						} }
					>
						<FieldGroup>
							<ApprovalModeField
								value={ mode }
								description={
									follows && chosen === undefined
										? __( 'This follows the bot’s setting for everyone.' )
										: undefined
								}
								disabled={ save.isPending }
								onChange={ setChosen }
							/>
							{ everyone !== undefined && (
								<ApprovalModeField
									everyone
									value={ everyone }
									description={ __(
										'Counts for people who haven’t chosen for themselves. Nobody can get a change approved that they couldn’t make.'
									) }
									disabled={ save.isPending }
									onChange={ setChosenEveryone }
								/>
							) }
						</FieldGroup>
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
