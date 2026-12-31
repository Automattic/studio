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
import { isSameException, useSiteApprovalMode } from '@/data/queries/use-site-approvals';
import { useSiteOrganizationMembers } from '@/data/queries/use-site-members';
import { getSiteConfirmationSettingLabel } from '@/data/site-confirmations';
import {
	getConfirmationOption,
	LiveBotConfirmationExceptionForm,
	LiveBotConfirmationExceptions,
} from './live-bot-confirmation-exceptions';
import { SettingsSelect } from './rows';
import styles from './style.module.css';
import type { SiteDetails } from '@/data/core';
import type { SiteApprovalException, SiteApprovalMode } from '@studio/providers';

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
				options={ [
					getConfirmationOption( 'ask', everyone ),
					getConfirmationOption( 'approve', everyone ),
				] }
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
	const { current, tools, save } = useSiteApprovalMode( site, bot.id );
	const roster = useSiteOrganizationMembers( site );
	const [ chosen, setChosen ] = useState< SiteApprovalMode >();
	const [ chosenEveryone, setChosenEveryone ] = useState< SiteApprovalMode >();
	const [ chosenExceptions, setChosenExceptions ] = useState< SiteApprovalException[] >();
	const saved = current.data?.exceptions;
	const exceptions = chosenExceptions ?? saved;
	const [ adding, setAdding ] = useState< boolean >();
	const addButton = useRef< HTMLButtonElement >( null );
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
					<DialogTitle>
						{ adding ? __( 'Add exception' ) : getSiteConfirmationSettingLabel() }
					</DialogTitle>
					<DialogDescription>
						{ adding
							? __( 'Choose a person, a change, or both. It counts once you save.' )
							: sprintf(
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
				) : adding ? (
					<LiveBotConfirmationExceptionForm
						people={ roster }
						tools={ tools }
						onCancel={ () => setAdding( false ) }
						onAdd={ ( added ) => {
							setChosenExceptions( [
								...( exceptions ?? [] ).filter( ( other ) => ! isSameException( other, added ) ),
								added,
							] );
							setAdding( false );
						} }
					/>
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
							const exceptionsChanged =
								exceptions?.length !== saved?.length ||
								exceptions?.some(
									( exception ) =>
										! saved?.some(
											( other ) =>
												isSameException( other, exception ) && other.mode === exception.mode
										)
								);
							if ( ! personalChanged && ! everyoneChanged && ! exceptionsChanged ) return onClose();
							// Kept for another try, once the bot's setting is saved.
							if ( personalChanged ) setChosen( mode );
							save
								.mutateAsync( {
									mode: personalChanged ? mode : undefined,
									everyone: everyoneChanged ? everyone : undefined,
									exceptions: exceptionsChanged ? exceptions : undefined,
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
							{ exceptions && (
								<LiveBotConfirmationExceptions
									exceptions={ exceptions }
									people={ roster }
									tools={ tools }
									disabled={ save.isPending }
									addButton={ addButton }
									focusAdd={ adding === false }
									onAdd={ () => setAdding( true ) }
									onRemove={ ( removed ) =>
										setChosenExceptions( exceptions.filter( ( other ) => other !== removed ) )
									}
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
