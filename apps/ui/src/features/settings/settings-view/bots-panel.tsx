import {
	AlertDialog,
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
import { EllipsisVerticalIcon, PencilIcon, TrashIcon } from '@studio/ds/icons';
import {
	AI_PROVIDER_IDS,
	findAiModel,
	getAiModels,
	getProviderAccountLabel,
} from '@studio/providers';
import { __, sprintf } from '@wordpress/i18n';
import { useId, useRef, useState } from 'react';
import { errorMessage } from '@/data/app-messages';
import {
	useOrganizationBots,
	useUpdateOrganizationBots,
} from '@/data/queries/use-organization-bots';
import { isLiveSiteId, useWorkspaceSites } from '@/data/queries/use-live-sites';
import { useConversationAgents } from '@/data/queries/use-site-conversations';
import { useSites } from '@/data/queries/use-sites';
import { useAiSettings } from '@/data/queries/use-ai-settings';
import { ModelProviderIcon } from '@/features/model-presentation';
import { useModelAccess } from '@/features/composer';
import { getRemoteSiteName } from '@/data/remote-site-name';
import { getSiteDisplayName } from '@/data/site-display-name';
import { AgentAvatar } from '@/lib/agent-avatar';
import { SettingsGroup, SettingsRow, SettingsSelect } from './rows';
import styles from './style.module.css';
import type { OrganizationBot, SiteDetails } from '@/data/core';
import type { ComponentProps } from 'react';

// Studio's own agent, which is always there. Only its model and what it answers change here.
const STUDIO_BOT_ID = 'studio';

const BotAvatar = ( props: ComponentProps< typeof AgentAvatar > ) => (
	<span className={ styles.botAvatar }>
		<AgentAvatar { ...props } />
	</span>
);

// The sites whose chats a bot can be in: the ones on this computer.
function useBotSites() {
	const { data } = useSites();
	return ( data ?? [] )
		.filter( ( { id } ) => ! isLiveSiteId( id ) )
		.map( ( { id, name } ) => ( { id, name: getSiteDisplayName( name ) } ) );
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
	const isFirst = ! bots.find( ( { id } ) => id === STUDIO_BOT_ID )?.answers;
	return saving && isFirst ? (
		<FieldDescription role="status">
			{ __( 'Getting your bots ready. The first time takes about a minute.' ) }
		</FieldDescription>
	) : null;
}

function StudioBotDialog( { bot, onClose }: { bot: OrganizationBot; onClose: () => void } ) {
	const save = useUpdateOrganizationBots();
	const { choice, field } = useBotModelField( bot, save.isPending );
	return (
		<Dialog open onOpenChange={ ( open ) => ! open && ! save.isPending && onClose() }>
			<DialogContent layout="compact">
				<DialogHeader>
					<DialogTitle>{ __( 'Edit bot' ) }</DialogTitle>
					<DialogDescription>
						{ __( 'The model WordPress Studio uses in your chats.' ) }
					</DialogDescription>
				</DialogHeader>
				<form
					className={ styles.providerDialogForm }
					onSubmit={ ( event ) => {
						event.preventDefault();
						if ( ! save.isPending ) {
							save.mutate( { id: STUDIO_BOT_ID, ...choice }, { onSuccess: onClose } );
						}
					} }
				>
					{ field }
					<SetupProgress bots={ [ bot ] } saving={ save.isPending } />
					{ save.error && <FieldError>{ errorMessage( save.error ) }</FieldError> }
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
	const save = useUpdateOrganizationBots();
	const [ name, setName ] = useState( bot?.name ?? '' );
	const [ job, setJob ] = useState( bot?.job ?? '' );
	const model = useBotModelField( bot, save.isPending );
	const sites = useBotSites();
	const [ allSites, setAllSites ] = useState( ! bot?.sites );
	const [ chosen, setChosen ] = useState( bot?.sites ?? [] );
	// A chosen site may have been deleted since.
	const chosenSites = sites
		.map( ( site ) => site.id )
		.filter( ( site ) => chosen.includes( site ) );
	const wanted = name.trim();
	// Two bots with one name can't be told apart when mentioned.
	const taken = bots.some(
		( other ) =>
			other.id !== bot?.id && other.name.toLocaleLowerCase() === wanted.toLocaleLowerCase()
	);
	// A bot that came from elsewhere may have its job in other words.
	const ready =
		!! wanted &&
		! taken &&
		( !! job.trim() || ( !! bot && ! bot.job ) ) &&
		( allSites || !! chosenSites.length );
	return (
		<Dialog open onOpenChange={ ( open ) => ! open && ! save.isPending && onClose() }>
			<DialogContent layout="compact">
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
						if ( ready && ! save.isPending ) {
							save.mutate(
								{
									id: bot?.id,
									name: wanted,
									job: job.trim(),
									...model.choice,
									sites: allSites ? undefined : chosenSites,
								},
								{ onSuccess: onClose }
							);
						}
					} }
				>
					<Field>
						<FieldLabel htmlFor={ `${ id }-name` }>{ __( 'Name' ) }</FieldLabel>
						<Input
							id={ `${ id }-name` }
							autoFocus
							autoComplete="off"
							maxLength={ 60 }
							placeholder={ __( 'Bookkeeper' ) }
							value={ name }
							disabled={ save.isPending }
							aria-invalid={ taken || undefined }
							aria-describedby={ taken ? `${ id }-taken` : undefined }
							onChange={ ( event ) => setName( event.target.value ) }
						/>
						{ taken && (
							<FieldError id={ `${ id }-taken` }>
								{ __( 'There’s already a bot with this name.' ) }
							</FieldError>
						) }
					</Field>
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
							disabled={ save.isPending }
							onChange={ ( event ) => setJob( event.target.value ) }
						/>
					</Field>
					{ model.field }
					<Field
						role="group"
						aria-labelledby={ `${ id }-sites` }
						aria-describedby={ `${ id }-sites-help` }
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
								<FieldLabel htmlFor={ `${ id }-all-sites` }>{ __( 'All sites' ) }</FieldLabel>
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
									<FieldLabel htmlFor={ `${ id }-site-${ site.id }` }>{ site.name }</FieldLabel>
								</Field>
							) ) }
						</div>
					</Field>
					<SetupProgress bots={ bots } saving={ save.isPending } />
					{ save.error && <FieldError>{ errorMessage( save.error ) }</FieldError> }
					<DialogFooter>
						<DialogClose render={ <Button /> } disabled={ save.isPending }>
							{ __( 'Cancel' ) }
						</DialogClose>
						<Button
							variant="accent"
							type="submit"
							loading={ save.isPending }
							disabled={ ! ready || save.isPending }
						>
							{ bot ? __( 'Save' ) : __( 'Add bot' ) }
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}

function BotRuleDialog( { bot, onClose }: { bot: OrganizationBot; onClose: () => void } ) {
	const id = useId();
	const save = useUpdateOrganizationBots();
	const [ rule, setRule ] = useState( bot.rule ?? '' );
	const ready = !! rule.trim() && ! save.isPending;
	return (
		<Dialog open onOpenChange={ ( open ) => ! open && ! save.isPending && onClose() }>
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
						if ( ready ) {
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
							onChange={ ( event ) => setRule( event.target.value ) }
						/>
					</Field>
					{ save.error && <FieldError>{ errorMessage( save.error ) }</FieldError> }
					<DialogFooter>
						<DialogClose render={ <Button /> } disabled={ save.isPending }>
							{ __( 'Cancel' ) }
						</DialogClose>
						<Button variant="accent" type="submit" loading={ save.isPending } disabled={ ! ready }>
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
	const remove = useUpdateOrganizationBots();
	return (
		<AlertDialog open onOpenChange={ ( open ) => ! open && ! remove.isPending && onClose() }>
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
				{ remove.error && <FieldError>{ errorMessage( remove.error ) }</FieldError> }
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

// The bots that live on a site, which its WordPress manages.
function SiteBotRows( { site }: { site: SiteDetails } ) {
	return useConversationAgents( site )?.map( ( bot ) => (
		<SettingsRow
			key={ bot.id }
			title={ bot.name }
			showCopyLink={ false }
			icon={ <BotAvatar name={ bot.name } icon={ bot.icon } /> }
			description={ getRemoteSiteName( site ) }
		/>
	) );
}

/** The bots in the chats on this computer: Studio's own agent, and the ones the user added. */
export function BotsPanel() {
	const { data, error, isFetching, refetch } = useOrganizationBots( { enabled: true } );
	const answers = useUpdateOrganizationBots();
	const sites = useBotSites();
	const liveSites = useWorkspaceSites()?.filter(
		( { id, agents } ) => isLiveSiteId( id ) && agents?.length
	);
	const [ dialog, setDialog ] = useState< {
		bot?: OrganizationBot;
		action?: 'delete' | 'rule';
	} | null >( null );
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
					disabled={ answers.isPending }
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
				disabled={ answers.isPending }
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
				{ bot.id !== STUDIO_BOT_ID && (
					<>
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
	const studio = data?.find( ( { id } ) => id === STUDIO_BOT_ID );
	const bots = ( data ?? [] ).filter( ( { id } ) => id !== STUDIO_BOT_ID );
	const close = () => setDialog( null );
	return (
		<div className={ styles.preferencesPanel }>
			<SettingsGroup
				title={ __( 'Your bots' ) }
				description={ __( 'Mention a bot in a local site’s chat and only that bot answers.' ) }
			>
				<SettingsRow
					title="WordPress Studio"
					showCopyLink={ false }
					icon={ <BotAvatar name="WordPress Studio" /> }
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
					description={ __( 'Give a bot a name and a job.' ) }
					error={ error && ! isFetching ? errorMessage( error ) : undefined }
				>
					{ error && ! data ? (
						<Button loading={ isFetching } onClick={ () => void refetch() }>
							{ __( 'Retry' ) }
						</Button>
					) : (
						<Button loading={ ! data } disabled={ ! data } onClick={ () => setDialog( {} ) }>
							{ __( 'Add bot' ) }
						</Button>
					) }
				</SettingsRow>
			</SettingsGroup>
			{ !! liveSites?.length && (
				<SettingsGroup
					title={ __( 'On your live sites' ) }
					description={ __( 'Each site’s admins manage its bots in WordPress.' ) }
				>
					{ liveSites.map( ( site ) => (
						<SiteBotRows key={ site.id } site={ site } />
					) ) }
				</SettingsGroup>
			) }
			{ dialog?.bot && dialog.action === 'delete' ? (
				<DeleteBotDialog bot={ dialog.bot } onClose={ close } />
			) : dialog?.bot?.id === STUDIO_BOT_ID && ! dialog.action ? (
				<StudioBotDialog bot={ dialog.bot } onClose={ close } />
			) : dialog?.bot && dialog.action === 'rule' ? (
				<BotRuleDialog bot={ dialog.bot } onClose={ close } />
			) : dialog ? (
				<BotFormDialog bot={ dialog.bot } bots={ data ?? [] } onClose={ close } />
			) : null }
		</div>
	);
}
