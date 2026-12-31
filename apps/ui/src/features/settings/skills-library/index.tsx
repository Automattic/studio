import {
	AlertDialog,
	Button,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyTitle,
	IconButton,
	InputGroup,
	InputGroupAddon,
	InputGroupInput,
	Tabs,
	TabsList,
	TabsScopeIndicator,
	TabsTrigger,
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from '@studio/ds';
import { LinkIcon, PlusIcon, SearchIcon, XIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { useRef } from 'react';
import { errorMessage, toast } from '@/data/app-messages';
import { SettingsGroup, SettingsRow, SettingsToggle } from '@/features/settings/settings-view/rows';
import styles from './style.module.css';
import type { ReactNode } from 'react';

interface LibrarySkill {
	id: string;
	displayName: string;
	description: string;
}

/** Whether a skill's name, command or description has the search text. */
export function matchesSkillSearch( skill: LibrarySkill, query: string ): boolean {
	return `${ skill.displayName } ${ skill.id } ${ skill.description }`
		.toLowerCase()
		.includes( query.trim().toLowerCase() );
}

/**
 * The Skills screen of the App and Site tabs, laid out like the other settings: a card that
 * says what the list holds, then the list under its search field.
 */
export function SkillsLibrary( {
	settingId,
	title,
	description,
	link,
	query,
	onQueryChange,
	filters,
	note,
	error,
	onAdd,
	children,
}: {
	settingId: string;
	title: string;
	// What the list holds and what its switches change.
	description: string;
	// Leads to the other tab's skills.
	link?: ReactNode;
	query: string;
	onQueryChange: ( query: string ) => void;
	filters?: ReactNode;
	// Says what the picked filter shows, when the card above does not.
	note?: string;
	error?: string;
	// Opens the form for a new skill, where the host can save one.
	onAdd?: () => void;
	children: ReactNode;
} ) {
	return (
		<div className={ styles.library } data-settings-target={ settingId }>
			<SettingsGroup title={ __( 'Skill library' ) }>
				<SettingsRow title={ title } description={ description } additionalContent={ link }>
					{ onAdd ? (
						<Button onClick={ onAdd }>
							<PlusIcon data-icon="inline-start" aria-hidden="true" />
							{ __( 'Add skill' ) }
						</Button>
					) : null }
				</SettingsRow>
			</SettingsGroup>
			<div className={ styles.list }>
				<div className={ styles.toolbar }>
					<InputGroup className={ styles.search }>
						<InputGroupInput
							placeholder={ __( 'Search skills' ) }
							aria-label={ __( 'Search skills' ) }
							value={ query }
							onChange={ ( event ) => onQueryChange( event.target.value ) }
							onKeyDown={ ( event ) => {
								if ( event.key === 'Escape' && query ) {
									event.stopPropagation();
									onQueryChange( '' );
								}
							} }
						/>
						<InputGroupAddon>
							<SearchIcon />
						</InputGroupAddon>
						{ query ? (
							<InputGroupAddon align="inline-end">
								<IconButton
									size="compact"
									icon={ <XIcon /> }
									label={ __( 'Clear search' ) }
									onClick={ () => onQueryChange( '' ) }
								/>
							</InputGroupAddon>
						) : null }
					</InputGroup>
					{ filters }
				</div>
				{ note ? <p className={ styles.note }>{ note }</p> : null }
				{ error ? <p className={ styles.error }>{ error }</p> : null }
				{ children }
			</div>
		</div>
	);
}

export { SkillEditor } from './skill-editor';

/** The app's segmented switch, to pick which skills the list shows; each side has its count. */
export function SkillsFilter< TValue extends string >( {
	label,
	options,
	value,
	onChange,
}: {
	label: string;
	options: Array< { value: TValue; label: string; count: number } >;
	value: TValue;
	onChange: ( value: TValue ) => void;
} ) {
	return (
		<Tabs
			className={ styles.filter }
			value={ value }
			onValueChange={ ( next: TValue ) => onChange( next ) }
		>
			<TabsList className={ styles.filterList } variant="scope" aria-label={ label }>
				{ options.map( ( option ) => (
					<TabsTrigger
						className={ styles.filterOption }
						key={ option.value }
						value={ option.value }
					>
						{ option.label }
						<span className={ styles.count }>{ option.count }</span>
					</TabsTrigger>
				) ) }
				<TabsScopeIndicator />
			</TabsList>
		</Tabs>
	);
}

/** The card of skill rows. */
export function SkillsList( { children }: { children: ReactNode } ) {
	return <SettingsGroup title={ __( 'Skills list' ) }>{ children }</SettingsGroup>;
}

/** Marks a skill Studio links to in `~/.agents/skills`, where the other agents use it too. */
export function LinkedSkillMark() {
	const label = __( 'Linked from ~/.agents/skills' );
	return (
		<Tooltip>
			<TooltipTrigger
				render={
					<span role="img" aria-label={ label } className={ styles.linked }>
						<LinkIcon aria-hidden="true" />
					</span>
				}
			/>
			<TooltipContent>{ label }</TooltipContent>
		</Tooltip>
	);
}

/** A skill: its name, command and description, its actions and its switch. */
export function SkillRow( {
	skill,
	badge,
	usedBy,
	enabled,
	onToggle,
	actions,
}: {
	skill: LibrarySkill;
	// What sets the skill apart from the others in the list, such as the mark of a linked one.
	badge?: ReactNode;
	// Who has the skill, where that is picked elsewhere.
	usedBy?: string;
	enabled: boolean;
	// No switch without it.
	onToggle?: ( enabled: boolean ) => void;
	actions?: ReactNode;
} ) {
	return (
		<SettingsRow
			title={ skill.displayName }
			// The command drops under a name it does not fit beside.
			wrapBadge
			badge={
				<>
					<code className={ styles.command }>/{ skill.id }</code>
					{ badge }
				</>
			}
			description={
				<>
					<span className={ styles.description }>{ skill.description }</span>
					{ usedBy && <span className={ styles.usedBy }>{ usedBy }</span> }
				</>
			}
			error={
				skill.description ? undefined : __( 'Add a description so agents know when to use it.' )
			}
		>
			{ actions }
			{ onToggle && (
				<SettingsToggle
					label={ skill.displayName }
					checked={ enabled && !! skill.description }
					disabled={ ! skill.description }
					onChange={ onToggle }
				/>
			) }
		</SettingsRow>
	);
}

export function SkillsEmpty( { title, children }: { title: string; children: ReactNode } ) {
	return (
		<Empty>
			<EmptyHeader>
				<EmptyTitle>{ title }</EmptyTitle>
				<EmptyDescription>{ children }</EmptyDescription>
			</EmptyHeader>
		</Empty>
	);
}

/** Asks before a skill's folder is deleted: that can't be undone. */
export function DeleteSkillDialog( {
	open,
	question,
	description,
	pending,
	error,
	onConfirm,
	onClose,
	onClosed,
}: {
	open: boolean;
	// Names the skill and where it is deleted from.
	question: string;
	description?: string;
	pending: boolean;
	error?: string;
	onConfirm: () => Promise< void >;
	onClose: () => void;
	onClosed: () => void;
} ) {
	const cancelRef = useRef< HTMLButtonElement >( null );
	const visit = useRef( 0 );
	const close = () => {
		visit.current++;
		onClose();
	};
	const confirm = async () => {
		const current = visit.current;
		const stillOpen = () => current === visit.current && !! cancelRef.current?.isConnected;
		try {
			await onConfirm();
			if ( stillOpen() ) close();
		} catch ( cause ) {
			if ( ! stillOpen() )
				toast.error( __( 'Couldn’t delete the skill' ), { description: errorMessage( cause ) } );
		}
	};
	return (
		<AlertDialog
			open={ open }
			onOpenChange={ ( isOpen ) => ! isOpen && close() }
			onOpenChangeComplete={ ( isOpen ) => ! isOpen && onClosed() }
		>
			<DialogContent layout="compact" initialFocus={ cancelRef }>
				<DialogHeader>
					<DialogTitle>{ question }</DialogTitle>
					<DialogDescription>
						{ description ??
							__( 'This removes the skill’s folder and all its files. You can’t undo this.' ) }
					</DialogDescription>
				</DialogHeader>
				{ error ? <p className={ styles.dialogError }>{ error }</p> : null }
				<DialogFooter>
					<Button ref={ cancelRef } disabled={ pending } onClick={ close }>
						{ __( 'Cancel' ) }
					</Button>
					<Button variant="destructive" loading={ pending } onClick={ confirm }>
						{ __( 'Delete' ) }
					</Button>
				</DialogFooter>
			</DialogContent>
		</AlertDialog>
	);
}
