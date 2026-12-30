import {
	Alert,
	AlertDescription,
	AlertDialog,
	AlertTitle,
	Button,
	Checkbox,
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	Field,
	FieldDescription,
	FieldError,
	FieldLabel,
	FieldTitle,
	IconButton,
	Input,
	Menu,
	Textarea,
} from '@studio/ds';
import {
	CameraIcon,
	EllipsisVerticalIcon,
	HandRaisedIcon,
	GlobeIcon,
	PencilIcon,
	TrashIcon,
	UsersIcon,
	SlidersHorizontalIcon,
} from '@studio/ds/icons';
import {
	AI_PROVIDER_IDS,
	findAiModel,
	getAiModels,
	getProviderAccountLabel,
} from '@studio/providers';
import { listPolicyTools } from '@studio/common/sites/bot-tools';
import { STUDIO_BOT } from '@studio/common/sites/bots';
import { __, sprintf } from '@wordpress/i18n';
import { useEffect, useId, useRef, useState } from 'react';
import { errorMessage, knownErrorDescription, toast } from '@/data/app-messages';
import {
	useOrganizationBots,
	useIsUpdatingOrganizationBots,
	useUpdateOrganizationBots,
} from '@/data/queries/use-organization-bots';
import { getSiteConfirmationSettingLabel } from '@/data/site-confirmations';
import { isLiveSiteId, useLiveBotSites, useWorkspaceSites } from '@/data/queries/use-live-sites';
import { useConversationAgents, useCreateSiteBot } from '@/data/queries/use-site-conversations';
import { useSites } from '@/data/queries/use-sites';
import { useAiSettings } from '@/data/queries/use-ai-settings';
import { ModelProviderIcon } from '@/features/model-presentation';
import { useModelAccess } from '@/features/composer';
import { getRemoteSiteName } from '@/data/remote-site-name';
import { getSiteDisplayName } from '@/data/site-display-name';
import { AgentAvatar } from '@/lib/agent-avatar';
import { BotAvatar } from './bot-avatar';
import { BotAccessDialog } from './bot-access-dialog';
import { useBotSkillsField } from './bot-skills-field';
import { useBotToolsField } from './bot-tools-field';
import { LiveBotConfirmationsDialog } from './live-bot-confirmations-dialog';
import { LiveBotToolsDialog } from './live-bot-tools-dialog';
import { SettingsGroup, SettingsRow, SettingsSelect } from './rows';
import styles from './style.module.css';
import type { OrganizationBot, SiteDetails } from '@/data/core';

// The sites whose chats a bot can be in: the ones on this computer.
function useBotSites() {
	const { data } = useSites();
	return ( data ?? [] )
		.filter( ( { id } ) => ! isLiveSiteId( id ) )
		.map( ( site ) => ( { ...site, name: getSiteDisplayName( site.name ) } ) );
}

// The models a bot can run on, by provider and id: the ones of every connected provider, without
// those the account has no credits for.
function useBotModels( bot?: OrganizationBot ) {
	const { data: settings } = useAiSettings();
	const { isModelLocked } = useModelAccess( {} );
	const models = AI_PROVIDER_IDS.flatMap( ( provider ) => {
		const account = settings?.accounts[ provider ];
		return account?.connected
			? getAiModels( provider, account )
					.filter( ( { id } ) => ! isModelLocked( id ) )
					.map( ( { id, label } ) => ( {
						value: `${ provider }:${ id }`,
						provider: provider as string,
						model: id as string,
						label: label(),
						icon: <ModelProviderIcon provider={ provider } method={ account.method } />,
						description: getProviderAccountLabel( provider, account ),
					} ) )
			: [];
	} );
	const saved = getModelValue( bot );
	if ( bot?.model && ! models.some( ( { value } ) => value === saved ) ) {
		return [
			...models,
			{
				value: saved,
				provider: bot.provider ?? '',
				model: bot.model,
				label: findAiModel( bot.model )?.model.label() ?? bot.model,
				icon: undefined,
				description: __( 'Not available now, so it uses the default model.' ),
			},
		];
	}
	return models;
}

const getModelValue = ( bot?: OrganizationBot ) =>
	bot?.model ? `${ bot.provider }:${ bot.model }` : '';

function useBotModelField( bot: OrganizationBot | undefined, disabled: boolean ) {
	const models = useBotModels( bot );
	const [ value, setValue ] = useState( getModelValue( bot ) );
	const picked = models.find( ( model ) => model.value === value );
	return {
		choice: { provider: picked?.provider || undefined, model: picked?.model },
		field: (
			<Field orientation="horizontal">
				<FieldTitle>{ __( 'Model' ) }</FieldTitle>
				<SettingsSelect
					label={ __( 'Model' ) }
					value={ value }
					options={ [ { value: '', label: __( 'Default' ) }, ...models ] }
					disabled={ disabled }
					onChange={ setValue }
				/>
			</Field>
		),
	};
}

// The first save sets the bots' WordPress up. Until then nothing says what Studio's own agent answers.
function SetupProgress( { bots, saving }: { bots: OrganizationBot[]; saving: boolean } ) {
	const isFirst = ! bots.find( ( { id } ) => id === STUDIO_BOT.id )?.answers;
	return saving && isFirst ? (
		<FieldDescription role="status">
			{ __( 'Getting your bots ready. This can take a minute.' ) }
		</FieldDescription>
	) : null;
}

// Closing a dialog doesn't stop its save, so a notice says when that fails.
function useFailureNotice( failure: string ) {
	const closed = useRef( false );
	useEffect( () => {
		closed.current = false;
		return () => {
			closed.current = true;
		};
	}, [] );
	return ( error: Error ) => {
		if ( closed.current ) toast.error( failure, { description: knownErrorDescription( error ) } );
	};
}

const useDialogUpdate = ( failure: string ) =>
	useUpdateOrganizationBots( { onError: useFailureNotice( failure ) } );

function SaveError( {
	title,
	error,
	description = knownErrorDescription( error ),
}: {
	title: string;
	error: Error | null;
	description?: string;
} ) {
	return error ? (
		<Alert variant="destructive">
			<AlertTitle>{ title }</AlertTitle>
			{ description && <AlertDescription>{ description }</AlertDescription> }
		</Alert>
	) : null;
}

function StudioBotDialog( { bot, onClose }: { bot: OrganizationBot; onClose: () => void } ) {
	const failure = __( 'Couldn’t save bot' );
	const save = useDialogUpdate( failure );
	const { choice, field } = useBotModelField( bot, save.isPending );
	const skills = useBotSkillsField( {
		isStudio: true,
		shared: bot.sharedSkills,
		sites: [],
		disabled: save.isPending,
	} );
	return (
		<Dialog
			open
			onOpenChange={ ( open, details ) => {
				if ( open ) return;
				if ( skills.leaveSkills && details.reason === 'escape-key' ) skills.leaveSkills();
				else onClose();
			} }
		>
			<DialogContent layout="compact">
				{ skills.picker || (
					<>
						<DialogHeader>
							<DialogTitle>{ __( 'Edit bot' ) }</DialogTitle>
							<DialogDescription>
								{ __( 'The model and skills WordPress Studio uses in your chats.' ) }
							</DialogDescription>
						</DialogHeader>
						<form
							className={ styles.providerDialogForm }
							onSubmit={ ( event ) => {
								event.preventDefault();
								if ( ! save.isPending ) {
									save.mutate(
										{ id: STUDIO_BOT.id, ...choice, sharedSkills: skills.sharedSkills },
										{ onSuccess: onClose }
									);
								}
							} }
						>
							{ field }
							{ skills.field }
							<SetupProgress bots={ [ bot ] } saving={ save.isPending } />
							<SaveError title={ failure } error={ save.error } />
							<DialogFooter>
								<DialogClose render={ <Button /> } disabled={ save.isPending }>
									{ __( 'Cancel' ) }
								</DialogClose>
								<Button variant="accent" type="submit" loading={ save.isPending }>
									{ __( 'Save' ) }
								</Button>
							</DialogFooter>
						</form>
					</>
				) }
			</DialogContent>
		</Dialog>
	);
}

async function resizeBotPicture( file: File ) {
	const bitmap = await createImageBitmap( file );
	try {
		const canvas = document.createElement( 'canvas' );
		canvas.width = canvas.height = 64;
		const context = canvas.getContext( '2d' );
		if ( ! context ) throw new Error();
		const { width, height } = bitmap;
		const side = Math.min( width, height );
		context.drawImage(
			bitmap,
			( width - side ) / 2,
			( height - side ) / 2,
			side,
			side,
			0,
			0,
			64,
			64
		);
		return canvas.toDataURL( 'image/png' );
	} finally {
		bitmap.close();
	}
}

function BotFormDialog( {
	bot,
	bots,
	onClose,
}: {
	// The bot to change; a new one without it.
	bot?: OrganizationBot;
	bots: OrganizationBot[];
	onClose: () => void;
} ) {
	const id = useId();
	const failure = __( 'Couldn’t save bot' );
	const save = useDialogUpdate( failure );
	const addFailure = __( 'Couldn’t add bot' );
	const add = useCreateSiteBot( {
		onSuccess: ( added ) => botLivesOnToast( added.name, getRemoteSiteName( added.site ) ),
		onError: useFailureNotice( addFailure ),
	} );
	const liveSites = useLiveBotSites();
	const [ siteId, setSiteId ] = useState( '' );
	const liveSite = ! bot ? liveSites.find( ( site ) => site.id === siteId ) : undefined;
	const liveBots = useConversationAgents( liveSite );
	const saving = save.isPending || add.isPending;
	const [ name, setName ] = useState( bot?.name ?? '' );
	const [ job, setJob ] = useState( bot?.job ?? '' );
	const [ icon, setIcon ] = useState< string >();
	const [ readingPicture, setReadingPicture ] = useState( false );
	const [ pictureError, setPictureError ] = useState( false );
	const pictureInput = useRef< HTMLInputElement >( null );
	const picture = icon ?? bot?.icon;
	const pictureLabel = picture ? __( 'Change bot picture' ) : __( 'Choose bot picture' );
	const model = useBotModelField( bot, save.isPending );
	const sites = useBotSites();
	const [ allSites, setAllSites ] = useState( ! bot?.sites );
	const [ chosen, setChosen ] = useState( bot?.sites ?? [] );
	// A chosen site may have been deleted since.
	const chosenSites = sites
		.map( ( site ) => site.id )
		.filter( ( site ) => chosen.includes( site ) );
	const tools = useBotToolsField(
		bot?.toolPolicy,
		allSites ? sites : sites.filter( ( site ) => chosenSites.includes( site.id ) ),
		save.isPending
	);
	const {
		field: skillsField,
		picker: skillPicker,
		leaveSkills,
		...skillChanges
	} = useBotSkillsField( {
		shared: bot?.sharedSkills,
		own: bot?.ownSkills,
		sites: allSites ? sites.map( ( { id } ) => id ) : chosenSites,
		disabled: save.isPending,
	} );
	const wanted = name.trim();
	// Two bots with one name can't be told apart when mentioned.
	const taken = ( liveSite ? liveBots ?? [] : bots ).some(
		( other ) =>
			other.id !== bot?.id && other.name.toLocaleLowerCase() === wanted.toLocaleLowerCase()
	);
	const [ submitted, setSubmitted ] = useState( false );
	const nameInput = useRef< HTMLInputElement >( null );
	const jobInput = useRef< HTMLTextAreaElement >( null );
	const noName = ! wanted;
	// A bot that came from elsewhere may have its job in other words.
	const noJob = ! job.trim() && ! ( bot && ! bot.job );
	const noSites = ! liveSite && ! allSites && ! chosenSites.length;
	const nameError = taken
		? __( 'Another bot has this name' )
		: submitted && noName && __( 'Enter a name' );
	const jobError = submitted && noJob && __( 'Say what it should do' );
	const sitesError = submitted && noSites && __( 'Choose at least one site' );
	return (
		<Dialog
			open
			onOpenChange={ ( open, details ) => {
				if ( open ) return;
				if ( leaveSkills && details.reason === 'escape-key' ) leaveSkills();
				else onClose();
			} }
		>
			<DialogContent layout="compact">
				{ skillPicker || (
					<>
						<DialogHeader>
							<DialogTitle>{ bot ? __( 'Edit bot' ) : __( 'Add bot' ) }</DialogTitle>
							<DialogDescription>
								{ __( 'It keeps its own memory, and answers when you mention it in a chat.' ) }
							</DialogDescription>
						</DialogHeader>
						<form
							className={ styles.providerDialogForm }
							onSubmit={ ( event ) => {
								event.preventDefault();
								if ( saving || ( ! liveSite && readingPicture ) ) return;
								const incomplete = noName || taken || noJob || noSites;
								setSubmitted( incomplete );
								if ( noName || taken ) nameInput.current?.focus();
								else if ( noJob ) jobInput.current?.focus();
								if ( incomplete ) return;
								if ( liveSite ) {
									add.mutate(
										{ site: liveSite, name: wanted, job: job.trim() },
										{ onSuccess: onClose }
									);
								} else {
									save.mutate(
										{
											id: bot?.id,
											name: wanted,
											job: job.trim(),
											icon,
											...model.choice,
											tools: tools.tools,
											...skillChanges,
											sites: allSites ? undefined : chosenSites,
										},
										{ onSuccess: onClose }
									);
								}
							} }
						>
							<div className={ liveSite ? undefined : styles.botPictureFields }>
								{ ! liveSite && (
									<div className={ styles.botPicture }>
										<Button
											type="button"
											variant="outline"
											aria-label={ pictureLabel }
											title={ pictureLabel }
											disabled={ save.isPending || readingPicture }
											onClick={ () => pictureInput.current?.click() }
										>
											{ picture || wanted ? (
												<AgentAvatar name={ wanted } icon={ picture } />
											) : (
												<CameraIcon />
											) }
										</Button>
										<input
											type="file"
											accept="image/png,image/jpeg,image/webp,image/gif"
											aria-label={ pictureLabel }
											ref={ pictureInput }
											hidden
											onChange={ async ( { currentTarget } ) => {
												const file = currentTarget.files?.[ 0 ];
												currentTarget.value = '';
												if ( ! file ) return;
												setReadingPicture( true );
												setPictureError( false );
												try {
													setIcon( await resizeBotPicture( file ) );
												} catch {
													setPictureError( true );
												} finally {
													setReadingPicture( false );
												}
											} }
										/>
										{ picture && (
											<Button
												type="button"
												variant="ghost"
												size="inline"
												disabled={ save.isPending || readingPicture }
												onClick={ () => {
													setIcon( '' );
													setPictureError( false );
												} }
											>
												{ __( 'Remove' ) }
											</Button>
										) }
									</div>
								) }
								<Field>
									<FieldLabel htmlFor={ `${ id }-name` }>{ __( 'Name' ) }</FieldLabel>
									<Input
										id={ `${ id }-name` }
										autoFocus
										autoComplete="off"
										maxLength={ 60 }
										placeholder={ __( 'Bookkeeper' ) }
										value={ name }
										disabled={ saving }
										ref={ nameInput }
										aria-invalid={ !! nameError || undefined }
										aria-describedby={ nameError ? `${ id }-name-error` : undefined }
										onChange={ ( event ) => setName( event.target.value ) }
									/>
									<FieldError id={ `${ id }-name-error` }>{ nameError }</FieldError>
								</Field>
								{ ! liveSite && pictureError && (
									<FieldError className={ styles.botPictureError } role="alert">
										{ __( 'Couldn’t open the picture. Try a PNG, JPEG, WebP, or GIF.' ) }
									</FieldError>
								) }
							</div>
							<Field>
								<FieldLabel htmlFor={ `${ id }-job` }>{ __( 'What should it do?' ) }</FieldLabel>
								<Textarea
									id={ `${ id }-job` }
									rows={ 4 }
									maxLength={ 4000 }
									placeholder={ __(
										'Keep track of which clients have paid, and draft reminders for the ones who haven’t.'
									) }
									value={ job }
									disabled={ saving }
									ref={ jobInput }
									aria-invalid={ !! jobError || undefined }
									aria-describedby={ jobError ? `${ id }-job-error` : undefined }
									onChange={ ( event ) => setJob( event.target.value ) }
								/>
								<FieldError id={ `${ id }-job-error` }>{ jobError }</FieldError>
							</Field>
							{ ! bot && liveSites.length > 0 && (
								<Field orientation="horizontal">
									<FieldTitle>{ __( 'Lives on' ) }</FieldTitle>
									<SettingsSelect
										label={ __( 'Lives on' ) }
										value={ liveSite?.id ?? '' }
										options={ [
											{ value: '', label: __( 'This computer' ) },
											...liveSites.map( ( site ) => ( {
												value: site.id,
												label: getRemoteSiteName( site ),
											} ) ),
										] }
										disabled={ saving }
										onChange={ ( value ) => {
											add.reset();
											setSiteId( value );
										} }
									/>
								</Field>
							) }
							{ liveSite ? (
								<FieldDescription>
									{ __(
										'It runs there even when your computer is off. After adding it, you can choose its tools and who can chat with it.'
									) }
								</FieldDescription>
							) : (
								<>
									{ model.field }
									{ tools.field }
									{ skillsField }
									<Field
										role="group"
										aria-labelledby={ `${ id }-sites` }
										aria-describedby={
											sitesError ? `${ id }-sites-help ${ id }-sites-error` : `${ id }-sites-help`
										}
									>
										<FieldTitle id={ `${ id }-sites` }>{ __( 'Sites' ) }</FieldTitle>
										<FieldDescription id={ `${ id }-sites-help` }>
											{ __( 'It’s the same bot on every site, with one memory.' ) }
										</FieldDescription>
										<div className={ styles.botSites }>
											<Field orientation="horizontal">
												<Checkbox
													id={ `${ id }-all-sites` }
													checked={ allSites }
													disabled={ save.isPending }
													onCheckedChange={ setAllSites }
												/>
												<FieldLabel htmlFor={ `${ id }-all-sites` }>
													{ __( 'All sites' ) }
												</FieldLabel>
											</Field>
											{ sites.map( ( site ) => (
												<Field key={ site.id } orientation="horizontal">
													<Checkbox
														id={ `${ id }-site-${ site.id }` }
														checked={ allSites || chosen.includes( site.id ) }
														disabled={ allSites || save.isPending }
														onCheckedChange={ ( checked ) =>
															setChosen( ( current ) =>
																checked
																	? [ ...current, site.id ]
																	: current.filter( ( value ) => value !== site.id )
															)
														}
													/>
													<FieldLabel htmlFor={ `${ id }-site-${ site.id }` }>
														{ site.name }
													</FieldLabel>
												</Field>
											) ) }
										</div>
										<FieldError id={ `${ id }-sites-error` }>{ sitesError }</FieldError>
									</Field>
									<SetupProgress bots={ bots } saving={ save.isPending } />
								</>
							) }
							{ liveSite ? (
								<SaveError
									title={ addFailure }
									error={ add.error }
									description={ add.error?.message }
								/>
							) : (
								<SaveError title={ failure } error={ save.error } />
							) }
							<DialogFooter>
								<DialogClose render={ <Button /> } disabled={ saving }>
									{ __( 'Cancel' ) }
								</DialogClose>
								<Button
									variant="accent"
									type="submit"
									loading={ saving }
									disabled={ ! liveSite && readingPicture }
								>
									{ bot ? __( 'Save' ) : __( 'Add bot' ) }
								</Button>
							</DialogFooter>
						</form>
					</>
				) }
			</DialogContent>
		</Dialog>
	);
}

/** Changes a bot from outside the Bots screen. */
export function EditBotDialog( { id, onClose }: { id: string; onClose: () => void } ) {
	const { data } = useOrganizationBots( { enabled: true } );
	const bot = data?.find( ( candidate ) => candidate.id === id );
	if ( ! bot ) return null;
	return bot.id === STUDIO_BOT.id ? (
		<StudioBotDialog bot={ bot } onClose={ onClose } />
	) : (
		<BotFormDialog bot={ bot } bots={ data ?? [] } onClose={ onClose } />
	);
}

function BotRuleDialog( { bot, onClose }: { bot: OrganizationBot; onClose: () => void } ) {
	const id = useId();
	const failure = __( 'Couldn’t save bot' );
	const save = useDialogUpdate( failure );
	const [ rule, setRule ] = useState( bot.rule ?? '' );
	const [ submitted, setSubmitted ] = useState( false );
	const ruleInput = useRef< HTMLTextAreaElement >( null );
	const ruleError = submitted && ! rule.trim() && __( 'Say which messages it answers' );
	return (
		<Dialog open onOpenChange={ ( open ) => ! open && onClose() }>
			<DialogContent layout="compact">
				<DialogHeader>
					<DialogTitle>
						{ sprintf(
							/* translators: %s: a bot's name. */
							__( 'When %s answers' ),
							bot.name
						) }
					</DialogTitle>
					<DialogDescription>
						{ __(
							'It reads each message and answers the ones that fit. When it’s the only bot that could answer, it always does.'
						) }
					</DialogDescription>
				</DialogHeader>
				<form
					className={ styles.providerDialogForm }
					onSubmit={ ( event ) => {
						event.preventDefault();
						if ( save.isPending ) return;
						setSubmitted( ! rule.trim() );
						if ( ! rule.trim() ) {
							ruleInput.current?.focus();
						} else {
							save.mutate(
								{ id: bot.id, answers: 'rule', rule: rule.trim() },
								{ onSuccess: onClose }
							);
						}
					} }
				>
					<Field>
						<FieldLabel htmlFor={ id }>{ __( 'Which messages should it answer?' ) }</FieldLabel>
						<Textarea
							id={ id }
							autoFocus
							rows={ 3 }
							maxLength={ 1000 }
							placeholder={ __( 'Questions about invoices, payments or clients.' ) }
							value={ rule }
							disabled={ save.isPending }
							ref={ ruleInput }
							aria-invalid={ !! ruleError || undefined }
							aria-describedby={ ruleError ? `${ id }-error` : undefined }
							onChange={ ( event ) => setRule( event.target.value ) }
						/>
						<FieldError id={ `${ id }-error` }>{ ruleError }</FieldError>
					</Field>
					<SaveError title={ failure } error={ save.error } />
					<DialogFooter>
						<DialogClose render={ <Button /> } disabled={ save.isPending }>
							{ __( 'Cancel' ) }
						</DialogClose>
						<Button variant="accent" type="submit" loading={ save.isPending }>
							{ __( 'Save' ) }
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}

function DeleteBotDialog( { bot, onClose }: { bot: OrganizationBot; onClose: () => void } ) {
	const cancel = useRef< HTMLButtonElement >( null );
	const failure = __( 'Couldn’t delete bot' );
	const remove = useDialogUpdate( failure );
	return (
		<AlertDialog open onOpenChange={ ( open ) => ! open && onClose() }>
			<DialogContent layout="compact" initialFocus={ cancel }>
				<DialogHeader>
					<DialogTitle>
						{ sprintf(
							/* translators: %s: a bot's name. */
							__( 'Delete %s?' ),
							bot.name
						) }
					</DialogTitle>
					<DialogDescription>
						{ __(
							'This deletes its instructions and everything it remembers. Its replies stay in your chats. You can’t undo this.'
						) }
					</DialogDescription>
				</DialogHeader>
				<SaveError title={ failure } error={ remove.error } />
				<DialogFooter>
					<Button ref={ cancel } disabled={ remove.isPending } onClick={ onClose }>
						{ __( 'Cancel' ) }
					</Button>
					<Button
						variant="destructive"
						loading={ remove.isPending }
						onClick={ () => remove.mutate( { remove: bot.id }, { onSuccess: onClose } ) }
					>
						{ __( 'Delete' ) }
					</Button>
				</DialogFooter>
			</DialogContent>
		</AlertDialog>
	);
}

// The live sites a bot can move to. WordPress.com says whether the one chosen can run bots.
const canTakeBots = ( { liveRemote, liveIssue }: SiteDetails ) =>
	liveRemote?.provider === 'wpcom' && ! liveIssue;

function botLivesOnToast( name: string, site: string ) {
	toast.success(
		sprintf(
			/* translators: 1: a bot's name. 2: a site's name. */
			__( '%1$s now lives on %2$s' ),
			name,
			site
		)
	);
}

function MoveBotDialog( {
	bot,
	sites,
	onClose,
}: {
	bot: OrganizationBot;
	sites: SiteDetails[];
	onClose: () => void;
} ) {
	const failure = __( 'Couldn’t move bot' );
	const move = useDialogUpdate( failure );
	const [ site, setSite ] = useState( sites[ 0 ].id );
	return (
		<Dialog open onOpenChange={ ( open ) => ! open && onClose() }>
			<DialogContent layout="compact">
				<DialogHeader>
					<DialogTitle>
						{ sprintf(
							/* translators: %s: a bot's name. */
							__( 'Move %s to a live site' ),
							bot.name
						) }
					</DialogTitle>
					<DialogDescription>
						{ __(
							'It keeps running when your computer is off, and the site’s team can chat with it. Its instructions, memory and automations go with it. Your chats and shared knowledge stay here, and it can’t reach this computer’s sites and files from there.'
						) }
					</DialogDescription>
				</DialogHeader>
				<form
					className={ styles.providerDialogForm }
					onSubmit={ ( event ) => {
						event.preventDefault();
						if ( move.isPending ) return;
						move.mutate(
							{ move: bot.id, site },
							{
								onSuccess: () => {
									botLivesOnToast(
										bot.name,
										getSiteDisplayName( sites.find( ( { id } ) => id === site )?.name ?? '' )
									);
									onClose();
								},
							}
						);
					} }
				>
					<Field orientation="horizontal">
						<FieldTitle>{ __( 'Site' ) }</FieldTitle>
						<SettingsSelect
							label={ __( 'Site' ) }
							value={ site }
							options={ sites.map( ( { id, name } ) => ( {
								value: id,
								label: getSiteDisplayName( name ),
							} ) ) }
							disabled={ move.isPending }
							onChange={ setSite }
						/>
					</Field>
					{ !! bot.toolPolicy && ! listPolicyTools( bot.toolPolicy ) && (
						<FieldDescription>
							{ __(
								'Its tool limits can’t be copied, so it starts there without tools. You can choose them after the move.'
							) }
						</FieldDescription>
					) }
					{ move.isPending && (
						<FieldDescription role="status">
							{ __( 'Moving. This can take a few minutes. It answers here until it’s done.' ) }
						</FieldDescription>
					) }
					<SaveError
						title={ failure }
						error={ move.error }
						description={ knownErrorDescription( move.error ) ?? move.error?.message }
					/>
					<DialogFooter>
						<DialogClose render={ <Button /> } disabled={ move.isPending }>
							{ __( 'Cancel' ) }
						</DialogClose>
						<Button variant="accent" type="submit" loading={ move.isPending }>
							{ __( 'Move' ) }
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}

// The bots that live on a site, which its WordPress manages.
function SiteBotRows( { site }: { site: SiteDetails } ) {
	return useConversationAgents( site )?.map( ( bot ) => (
		<SiteBotRow key={ bot.id } site={ site } bot={ bot } />
	) );
}

function SiteBotRow( {
	site,
	bot,
}: {
	site: SiteDetails;
	bot: { id: string; name: string; icon?: string };
} ) {
	const trigger = useRef< HTMLButtonElement >( null );
	const [ open, setOpen ] = useState< 'access' | 'tools' | 'confirmations' >();
	const dialog = { site, bot, returnFocus: trigger, onClose: () => setOpen( undefined ) };
	return (
		<SettingsRow
			title={ bot.name }
			showCopyLink={ false }
			icon={ <BotAvatar name={ bot.name } icon={ bot.icon } /> }
			description={ getRemoteSiteName( site ) }
		>
			<Menu.Root>
				<Menu.Trigger
					render={
						<IconButton
							ref={ trigger }
							icon={ <EllipsisVerticalIcon /> }
							label={ sprintf(
								/* translators: %s: a bot's name. */
								__( 'Actions for %s' ),
								bot.name
							) }
						/>
					}
				/>
				<Menu.Popup side="bottom" align="end">
					<Menu.Item onClick={ () => setOpen( 'access' ) }>
						<UsersIcon />
						{ __( 'Who can chat' ) }
					</Menu.Item>
					<Menu.Item onClick={ () => setOpen( 'tools' ) }>
						<SlidersHorizontalIcon />
						{ __( 'Tools' ) }
					</Menu.Item>
					<Menu.Item onClick={ () => setOpen( 'confirmations' ) }>
						<HandRaisedIcon />
						{ getSiteConfirmationSettingLabel() }
					</Menu.Item>
				</Menu.Popup>
			</Menu.Root>
			{ open === 'access' && <BotAccessDialog { ...dialog } /> }
			{ open === 'tools' && <LiveBotToolsDialog { ...dialog } /> }
			{ open === 'confirmations' && <LiveBotConfirmationsDialog { ...dialog } /> }
		</SettingsRow>
	);
}

/** The bots in the chats on this computer: Studio's own agent, and the ones the user added. */
export function BotsPanel() {
	const { data, error, isFetching, refetch } = useOrganizationBots( { enabled: true } );
	const answers = useUpdateOrganizationBots();
	const isUpdating = useIsUpdatingOrganizationBots();
	const sites = useBotSites();
	const workspaceSites = useWorkspaceSites();
	const liveSites = useLiveBotSites();
	const botHosts = workspaceSites?.filter( canTakeBots ) ?? [];
	const [ dialog, setDialog ] = useState< {
		bot?: OrganizationBot;
		action?: 'delete' | 'rule' | 'move';
	} | null >( null );
	// A dialog shows its own progress until it's closed.
	const isSavingClosed = isUpdating && ! answers.isPending && ! dialog;
	const answersChange =
		answers.variables && 'answers' in answers.variables ? answers.variables : undefined;
	const getAnswersError = ( { id }: OrganizationBot ) =>
		answers.error && answersChange?.id === id ? errorMessage( answers.error ) : undefined;
	const describeSites = ( ids: string[] ) => {
		const names = sites.filter( ( { id } ) => ids.includes( id ) ).map( ( { name } ) => name );
		return names.length
			? sprintf(
					/* translators: %s: the names of one or more sites, separated by commas. */
					__( 'Only on %s' ),
					names.join( ', ' )
			  )
			: __( 'Not on any site' );
	};
	// Which messages a bot answers when they mention no one.
	const renderAnswers = ( bot: OrganizationBot ) => (
		<>
			{ bot.answers === 'rule' && (
				<IconButton
					icon={ <PencilIcon /> }
					label={ sprintf(
						/* translators: %s: a bot's name. */
						__( 'Change which messages %s answers' ),
						bot.name
					) }
					disabled={ isUpdating }
					onClick={ () => setDialog( { bot, action: 'rule' } ) }
				/>
			) }
			<SettingsSelect
				label={ sprintf(
					/* translators: %s: a bot's name. */
					__( 'When %s answers' ),
					bot.name
				) }
				value={
					( answers.isPending && answersChange?.id === bot.id
						? answersChange.answers
						: bot.answers ) ?? null
				}
				options={ [
					{ value: 'mention', label: __( 'When mentioned' ) },
					{ value: 'rule', label: __( 'When it fits a rule' ) },
					{ value: 'always', label: __( 'Every message' ) },
				] }
				// Someone can turn a bot off in its WordPress.
				placeholder={ __( 'Never' ) }
				disabled={ isUpdating }
				onChange={ ( value ) => {
					if ( value === 'rule' ) setDialog( { bot, action: 'rule' } );
					else if ( value !== 'never' ) answers.mutate( { id: bot.id, answers: value } );
				} }
			/>
		</>
	);
	const renderActions = ( bot: OrganizationBot ) => (
		<Menu.Root>
			<Menu.Trigger
				render={
					<IconButton
						disabled={ isUpdating }
						icon={ <EllipsisVerticalIcon /> }
						label={ sprintf(
							/* translators: %s: a bot's name. */
							__( 'Actions for %s' ),
							bot.name
						) }
					/>
				}
			/>
			<Menu.Popup side="bottom" align="end">
				<Menu.Item onClick={ () => setDialog( { bot } ) }>
					<PencilIcon />
					{ __( 'Edit' ) }
				</Menu.Item>
				{ bot.id !== STUDIO_BOT.id && (
					<>
						{ botHosts.length > 0 && (
							<Menu.Item onClick={ () => setDialog( { bot, action: 'move' } ) }>
								<GlobeIcon />
								{ __( 'Move to a live site' ) }
							</Menu.Item>
						) }
						<Menu.Separator />
						<Menu.Item destructive onClick={ () => setDialog( { bot, action: 'delete' } ) }>
							<TrashIcon />
							{ __( 'Delete' ) }
						</Menu.Item>
					</>
				) }
			</Menu.Popup>
		</Menu.Root>
	);
	const studio = data?.find( ( { id } ) => id === STUDIO_BOT.id );
	const bots = ( data ?? [] ).filter( ( { id } ) => id !== STUDIO_BOT.id );
	const close = () => setDialog( null );
	return (
		<div className={ styles.preferencesPanel }>
			<SettingsGroup
				title={ __( 'Your bots' ) }
				description={ __( 'Mention a bot in a local site’s chat and only that bot answers.' ) }
			>
				<SettingsRow
					title={ STUDIO_BOT.name }
					showCopyLink={ false }
					icon={ <BotAvatar { ...STUDIO_BOT } /> }
					description={ __( 'Builds and changes your sites.' ) }
					error={ studio && getAnswersError( studio ) }
				>
					{ studio && (
						<>
							{ /* Alone, it answers every message. */ }
							{ bots.length > 0 && renderAnswers( studio ) }
							{ renderActions( studio ) }
						</>
					) }
				</SettingsRow>
				{ bots.map( ( bot ) => (
					<SettingsRow
						key={ bot.id }
						error={ getAnswersError( bot ) }
						title={ bot.name }
						showCopyLink={ false }
						icon={ <BotAvatar name={ bot.name } icon={ bot.icon } /> }
						description={
							( bot.job || bot.sites ) && (
								<>
									{ bot.job && <span className={ styles.botJob }>{ bot.job }</span> }
									{ bot.sites && (
										<span className={ styles.botJob }>{ describeSites( bot.sites ) }</span>
									) }
								</>
							)
						}
					>
						{ renderAnswers( bot ) }
						{ renderActions( bot ) }
					</SettingsRow>
				) ) }
				<SettingsRow
					title={ __( 'Add bot' ) }
					settingId="add-bot"
					description={
						isSavingClosed ? (
							<span role="status">
								{ __( 'Saving your changes. The first time can take a minute.' ) }
							</span>
						) : (
							__( 'Give a bot a name and a job.' )
						)
					}
					error={ error && ! isFetching ? errorMessage( error ) : undefined }
				>
					{ error && ! data ? (
						<Button loading={ isFetching } onClick={ () => void refetch() }>
							{ __( 'Retry' ) }
						</Button>
					) : (
						<Button
							loading={ ! data || isSavingClosed }
							disabled={ ! data || isUpdating }
							onClick={ () => setDialog( {} ) }
						>
							{ __( 'Add bot' ) }
						</Button>
					) }
				</SettingsRow>
			</SettingsGroup>
			{ !! liveSites.length && (
				<SettingsGroup
					title={ __( 'On your live sites' ) }
					description={ __( 'Each site’s admins manage its bots.' ) }
				>
					{ liveSites.map( ( site ) => (
						<SiteBotRows key={ site.id } site={ site } />
					) ) }
				</SettingsGroup>
			) }
			{ dialog?.bot && dialog.action === 'delete' ? (
				<DeleteBotDialog bot={ dialog.bot } onClose={ close } />
			) : dialog?.bot && dialog.action === 'move' ? (
				<MoveBotDialog bot={ dialog.bot } sites={ botHosts } onClose={ close } />
			) : dialog?.bot?.id === STUDIO_BOT.id && ! dialog.action ? (
				<StudioBotDialog bot={ dialog.bot } onClose={ close } />
			) : dialog?.bot && dialog.action === 'rule' ? (
				<BotRuleDialog bot={ dialog.bot } onClose={ close } />
			) : dialog ? (
				<BotFormDialog bot={ dialog.bot } bots={ data ?? [] } onClose={ close } />
			) : null }
		</div>
	);
}
