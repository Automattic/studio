import {
	Button,
	Dialog,
	DialogClose,
	DialogContent,
	DialogHeader,
	DialogFooter,
	DialogTitle,
	Spinner,
} from '@studio/ds';
import { __ } from '@wordpress/i18n';
import { useEffect, useRef, useState } from 'react';
import { errorMessage } from '@/data/app-messages';
import { useConversationAgents, useEditSiteBot } from '@/data/queries/use-site-conversations';
import { SaveError, useBotFormFields, useFailureNotice } from './bot-form-fields';
import { useBotSkillsField } from './bot-skills-field';
import styles from './style.module.css';
import type { RefObject } from 'react';
import type { SiteDetails } from '@/data/core';
import type { SiteBotChanges, SiteBotDetails } from '@studio/providers';

type EditDialogProps = {
	site: SiteDetails;
	bot: { id: string; name: string };
	onClose: () => void;
	returnFocus: RefObject< HTMLButtonElement | null >;
};

function EditBotForm( {
	site,
	bot,
	details,
	save,
	failure,
	onClose,
	leaveRef,
}: Omit< EditDialogProps, 'returnFocus' > & {
	// Goes back from the skill picker, while it has the dialog to itself.
	leaveRef: RefObject< ( () => void ) | undefined >;
	details: SiteBotDetails;
	save: ReturnType< typeof useEditSiteBot >[ 'save' ];
	failure: string;
} ) {
	const bots = useConversationAgents( site );
	const [ originalName ] = useState( bot.name.trim() );
	const fields = useBotFormFields( {
		bot: { ...bot, job: details.job },
		bots: bots ?? [],
		disabled: save.isPending,
	} );
	const picked =
		details.shared?.filter( ( skill ) => skill.picked ).map( ( { name } ) => name ) ?? [];
	const { picker, leaveSkills, field, sharedSkills, ownSkillChanges } = useBotSkillsField( {
		own: details.ownSkills,
		shared: picked,
		sharedSiteSkills: details.shared,
		sites: [],
		disabled: save.isPending,
	} );
	useEffect( () => {
		leaveRef.current = leaveSkills;
	} );
	return (
		<>
			{ picker || (
				<>
					<DialogHeader>
						<DialogTitle>{ __( 'Edit bot' ) }</DialogTitle>
					</DialogHeader>
					<form
						className={ styles.providerDialogForm }
						onSubmit={ ( event ) => {
							event.preventDefault();
							if ( save.isPending || ! fields.validate() ) return;
							const changes: SiteBotChanges = {};
							if ( fields.name !== originalName ) changes.name = fields.name;
							if ( fields.job !== details.job.trim() ) changes.job = fields.job;
							if (
								sharedSkills &&
								( sharedSkills.length !== picked.length ||
									picked.some( ( name ) => ! sharedSkills.includes( name ) ) )
							) {
								changes.sharedSkills = sharedSkills;
							}
							const { remove } = ownSkillChanges;
							const saveSkills = ownSkillChanges.save.filter(
								( skill ) =>
									! details.ownSkills?.some(
										( original ) =>
											original.name === skill.name &&
											original.description === skill.description &&
											original.instructions === skill.instructions
									)
							);
							if ( saveSkills.length || remove.length )
								changes.ownSkills = { save: saveSkills, remove };
							if ( Object.keys( changes ).length ) save.mutate( changes, { onSuccess: onClose } );
							else onClose();
						} }
					>
						{ fields.nameField }
						{ fields.jobField }
						{ details.shared && field }
						<SaveError
							title={ failure }
							error={ save.error }
							description={ save.error ? errorMessage( save.error ) : undefined }
						/>
						<DialogFooter>
							<DialogClose render={ <Button /> } disabled={ save.isPending }>
								{ __( 'Cancel' ) }
							</DialogClose>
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
				</>
			) }
		</>
	);
}

/** Changes the name, job and skills of a bot that lives on a live site. */
export function LiveBotEditDialog( { site, bot, onClose, returnFocus }: EditDialogProps ) {
	const failure = __( 'Couldn’t save bot' );
	const { details, save } = useEditSiteBot(
		site,
		bot.id,
		useFailureNotice( failure, errorMessage )
	);
	const leaveRef = useRef< () => void >( undefined );
	return (
		<Dialog
			open
			onOpenChange={ ( open, event ) => {
				if ( open ) return;
				if ( leaveRef.current && event.reason === 'escape-key' ) {
					event.cancel();
					leaveRef.current();
				} else onClose();
			} }
		>
			<DialogContent layout="compact" finalFocus={ returnFocus }>
				{ details.data ? (
					<EditBotForm
						site={ site }
						bot={ bot }
						onClose={ onClose }
						leaveRef={ leaveRef }
						details={ details.data }
						save={ save }
						failure={ failure }
					/>
				) : (
					<>
						<DialogHeader>
							<DialogTitle>{ __( 'Edit bot' ) }</DialogTitle>
						</DialogHeader>
						{ details.error ? (
							<SaveError
								title={ __( 'Couldn’t load bot' ) }
								error={ details.error }
								description={ errorMessage( details.error ) }
							/>
						) : (
							<p role="status" className={ styles.botAccessLoading }>
								<Spinner />
								{ __( 'Loading bot…' ) }
							</p>
						) }
					</>
				) }
			</DialogContent>
		</Dialog>
	);
}
