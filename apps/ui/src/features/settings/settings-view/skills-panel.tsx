import { Button, Menu } from '@studio/ds';
import { STUDIO_BOT } from '@studio/common/sites/bots';
import { __, sprintf } from '@wordpress/i18n';
import { useState } from 'react';
import { toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { useOrganizationBots } from '@/data/queries/use-organization-bots';
import { useGlobalSkills, useUpdateGlobalSkills } from '@/data/queries/use-global-skills';
import { SettingsHelpLink } from '../settings-help-link';
import {
	DeleteSkillDialog,
	LinkedSkillMark,
	matchesSkillSearch,
	SkillEditor,
	SkillRow,
	SkillsEmpty,
	SkillsFilter,
	SkillsLibrary,
	SkillsList,
} from '@/features/settings/skills-library';
import { getFileManager } from '@/features/sites';
import { SkillActions } from '../skill-actions';
import { SettingsLoadState, SettingsSectionLink } from './rows';
import type { GlobalSkill, GlobalSkillSource, SkillDraft } from '@/data/core';

/**
 * The user's skills for all sites: the ones in Studio's folder, and the ones the other
 * agents on this computer keep, which Studio links into its folder once switched on.
 */
export function SkillsPanel( {
	forBots,
	onManageSite,
	onCreateInChat,
}: {
	// Each bot has only the skills picked for it.
	forBots?: boolean;
	onManageSite?: () => void;
	// Opens a chat where the agent writes the skill from what the user typed.
	onCreateInChat?: ( draft: SkillDraft ) => void;
} ) {
	const connector = useConnector();
	const { localMachine } = connector.capabilities;
	const { data: skills, isLoading, isError, refetch } = useGlobalSkills();
	const update = useUpdateGlobalSkills();
	const fileManager = getFileManager();
	const { data: bots } = useOrganizationBots( { enabled: !! forBots } );
	const [ query, setQuery ] = useState( '' );
	const [ source, setSource ] = useState< GlobalSkillSource >( 'studio' );
	const [ deleting, setDeleting ] = useState< GlobalSkill | null >( null );
	const [ deleteOpen, setDeleteOpen ] = useState( false );
	// The form that takes the list's place: a new skill, or the one with this id.
	const [ editing, setEditing ] = useState< { id?: string } | null >( null );
	if ( ! skills ) {
		return (
			<SettingsLoadState loadFailed={ ! isLoading && isError } onRetry={ () => void refetch() } />
		);
	}
	const fromStudio = skills.filter( ( skill ) => skill.source === 'studio' );
	// Another computer's `~/.agents/skills` is not the user's.
	const fromAgents = localMachine ? skills.filter( ( skill ) => skill.source === 'agents' ) : [];
	const listed = source === 'agents' && localMachine ? fromAgents : fromStudio;
	const shown = listed.filter( ( skill ) => matchesSkillSearch( skill, query ) );

	// Studio's own agent has every skill until some are picked for it.
	const describeUse = ( skill: GlobalSkill ) => {
		if ( ! skill.description || ! bots ) return undefined;
		if ( ! skill.enabled ) return __( 'Off for all bots' );
		const names = bots
			.filter( ( { id, sharedSkills } ) =>
				sharedSkills ? sharedSkills.includes( skill.id ) : id === STUDIO_BOT.id
			)
			.map( ( { name } ) => name );
		return names.length
			? sprintf(
					/* translators: %s: the names of one or more bots, separated by commas. */
					__( 'Used by %s' ),
					names.join( ', ' )
			  )
			: __( 'Not used by any bot' );
	};

	const actionsFor = ( skill: GlobalSkill, canEdit: boolean ) => (
		<SkillActions
			name={ skill.displayName }
			removeLabel={ __( 'Delete' ) }
			onEdit={
				canEdit && skill.source === 'studio' ? () => setEditing( { id: skill.id } ) : undefined
			}
			onRemove={
				skill.source === 'studio'
					? () => {
							update.reset();
							setDeleting( skill );
							setDeleteOpen( true );
					  }
					: undefined
			}
		>
			{ localMachine ? (
				<Menu.Item
					onClick={ () =>
						void connector.openGlobalSkill( skill.source, skill.id ).catch( ( error: Error ) => {
							toast.error( __( 'Couldn’t open the skill' ), { description: error.message } );
						} )
					}
				>
					{ fileManager.logo }
					{ fileManager.label }
				</Menu.Item>
			) : null }
		</SkillActions>
	);
	const edited = fromStudio.find( ( skill ) => skill.id === editing?.id );
	const deleteDialog = (
		<DeleteSkillDialog
			open={ deleteOpen }
			question={ sprintf(
				/* translators: %s: the skill’s name. */
				__( 'Delete “%s” from all sites?' ),
				deleting?.displayName ?? ''
			) }
			description={
				deleting?.linked
					? __(
							'This also removes the linked folder from ~/.agents/skills, where your other agents use it. You can’t undo this.'
					  )
					: undefined
			}
			pending={ update.isPending }
			error={ update.error?.message }
			onConfirm={ async () => {
				if ( ! deleting ) return;
				await update.mutateAsync( { remove: deleting.id } );
				setEditing( ( current ) => ( current?.id === deleting.id ? null : current ) );
			} }
			onClose={ () => setDeleteOpen( false ) }
			onClosed={ () => {
				setDeleting( null );
				update.reset();
			} }
		/>
	);

	if ( editing ) {
		return (
			<>
				<SkillEditor
					key={ editing.id ?? '' }
					siteId={ null }
					scopeLabel={ __( 'All sites' ) }
					skillId={ editing.id }
					actions={ edited ? actionsFor( edited, false ) : undefined }
					onBack={ () => {
						setEditing( null );
						setSource( 'studio' );
					} }
					onCreateInChat={ onCreateInChat }
				/>
				{ deleteDialog }
			</>
		);
	}

	return (
		<SkillsLibrary
			settingId="global-skills"
			query={ query }
			onQueryChange={ setQuery }
			filters={
				localMachine ? (
					<SkillsFilter
						label={ __( 'Where skills are kept' ) }
						value={ source }
						onChange={ setSource }
						options={ [
							{ value: 'studio', label: __( 'WordPress Studio' ), count: fromStudio.length },
							{ value: 'agents', label: __( 'Other AI apps' ), count: fromAgents.length },
						] }
					/>
				) : null
			}
			title={ forBots ? __( 'Skills for your bots' ) : __( 'Skills for all sites' ) }
			description={
				forBots
					? __( 'How to do certain tasks. Edit a bot to pick the ones it uses.' )
					: __( 'Agents use these skills in any site’s chat.' )
			}
			link={
				onManageSite ? (
					<SettingsSectionLink onClick={ onManageSite }>
						{ __( 'Skills for this site' ) }
					</SettingsSectionLink>
				) : null
			}
			note={
				listed === fromAgents
					? __(
							'Skills in ~/.agents/skills, the folder your other agents use. Switch one on to add it to WordPress Studio.'
					  )
					: undefined
			}
			error={ update.error && ! deleteOpen ? update.error.message : undefined }
			onAdd={ () => setEditing( {} ) }
		>
			{ shown.length ? (
				<SkillsList>
					{ shown.map( ( skill ) => (
						<SkillRow
							key={ `${ skill.source }/${ skill.id }` }
							skill={ skill }
							badge={ skill.linked ? <LinkedSkillMark /> : null }
							usedBy={ forBots && skill.source === 'studio' ? describeUse( skill ) : undefined }
							enabled={ skill.enabled }
							// What a bot has is picked where the bot is edited.
							onToggle={
								forBots && skill.source === 'studio'
									? undefined
									: ( enabled ) => update.mutate( { source: skill.source, id: skill.id, enabled } )
							}
							actions={
								<>
									{ forBots && skill.source === 'studio' && ! skill.enabled && (
										<Button
											aria-label={ sprintf(
												/* translators: %s: the skill’s name. */
												__( 'Turn on %s' ),
												skill.displayName
											) }
											onClick={ () =>
												update.mutate( { source: 'studio', id: skill.id, enabled: true } )
											}
										>
											{ __( 'Turn on' ) }
										</Button>
									) }
									{ actionsFor( skill, true ) }
								</>
							}
						/>
					) ) }
				</SkillsList>
			) : listed.length ? (
				<SkillsEmpty title={ __( 'No skills found' ) }>{ __( 'Try another search.' ) }</SkillsEmpty>
			) : listed === fromAgents ? (
				<SkillsEmpty title={ __( 'No skills found on this computer' ) }>
					{ __( 'Skills your other agents save in ~/.agents/skills show here.' ) }
				</SkillsEmpty>
			) : (
				<SkillsEmpty title={ __( 'No skills for all sites yet' ) }>
					{ __( 'Add a skill here or place its folder in ~/.studio/skills.' ) }{ ' ' }
					<SettingsHelpLink docsLinksKey="docsSkills" />
				</SkillsEmpty>
			) }
			{ deleteDialog }
		</SkillsLibrary>
	);
}
