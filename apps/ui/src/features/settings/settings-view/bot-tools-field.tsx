import {
	Badge,
	Checkbox,
	Field,
	FieldContent,
	FieldDescription,
	FieldLabel,
	FieldTitle,
	Input,
} from '@studio/ds';
import {
	BOT_TOOL_CHOICES,
	getBotToolAccess,
	listPolicyTools,
	OWN_TOOLS,
	parseToolPolicy,
	READ_TOOLS,
	type BotToolAccess,
	type BotToolChoice,
} from '@studio/common/sites/bot-tools';
import { __, sprintf } from '@wordpress/i18n';
import { useId, useState } from 'react';
import { useSiteAbilities } from '@/data/queries/use-site-agents';
import { SettingsSelect } from './rows';
import styles from './style.module.css';
import type { SiteDetails } from '@/data/core';

type Picked = BotToolAccess | string[];

const CHOICES = Object.entries( BOT_TOOL_CHOICES ).map( ( [ id, choice ] ) => ( {
	id: id as BotToolChoice,
	anything: false,
	...choice,
} ) );
const ALL_TOOLS = CHOICES.flatMap( ( { tools } ) => tools );

const getAccessOptions = () => [
	{
		value: 'all' as const,
		label: __( 'Everything' ),
		description: __( 'It can change sites and files, and run commands.' ),
	},
	{
		value: 'read' as const,
		label: __( 'Read-only' ),
		description: __( 'It can read sites and files, but not change them.' ),
	},
	{
		value: 'chat' as const,
		label: __( 'Chat only' ),
		description: __( 'It has its memory, automations and skills, and what your bots share.' ),
	},
	{
		value: 'custom' as const,
		label: __( 'Custom' ),
		description: __( 'You pick each tool.' ),
	},
];

const getGroupLabels = () => ( {
	own: __( 'Memory, automations and skills' ),
	read: __( 'Read' ),
	change: __( 'Make changes' ),
} );

const getChoiceLabels = (): Record< BotToolChoice, string > => ( {
	memory: __( 'Save to its memory' ),
	readKnowledge: __( 'Read what your bots share' ),
	saveKnowledge: __( 'Add to what your bots share' ),
	automations: __( 'Set up automations' ),
	readFiles: __( 'Read and search files' ),
	readWordPress: __( 'Look up content and settings in WordPress' ),
	listSites: __( 'See your sites and previews' ),
	lookAtPages: __( 'Look at pages' ),
	checkSpeed: __( 'Check a site’s speed' ),
	checkSeo: __( 'Check a site’s SEO' ),
	searchChats: __( 'Search a site’s other chats' ),
	findDomains: __( 'Look up domains' ),
	changeFiles: __( 'Write and edit files' ),
	runCommands: __( 'Run commands on this computer' ),
	changeWordPress: __( 'Run any WP-CLI command' ),
	designPages: __( 'Design and build pages' ),
	curateAdmin: __( 'Curate wp-admin' ),
	generateImages: __( 'Generate images' ),
	createSites: __( 'Create sites' ),
	runSites: __( 'Start, stop and set up sites' ),
	deleteSites: __( 'Delete sites' ),
	moveSites: __( 'Import and export sites' ),
	sharePreviews: __( 'Share, update and delete previews' ),
	pushSites: __( 'Push to a live site' ),
	pullSites: __( 'Pull from a live site' ),
	changeLiveSites: __( 'Change WordPress.com sites' ),
	changeDomains: __( 'Change domains' ),
	saveSkills: __( 'Save skills' ),
	askForNotes: __( 'Open a page for your notes' ),
	offerChats: __( 'Suggest a new chat' ),
	sendFeedback: __( 'Send feedback to the Studio team' ),
} );

// The names to start picking from: what the bot can use now.
function getStartingTools( picked: Picked | undefined, policy: unknown ): string[] {
	if ( Array.isArray( picked ) ) return picked;
	if ( picked === 'all' ) return ALL_TOOLS;
	if ( picked ) return picked === 'read' ? [ ...OWN_TOOLS, ...READ_TOOLS ] : OWN_TOOLS;
	const denied = parseToolPolicy( policy );
	return denied?.mode === 'deny' && ! denied.categories.length
		? ALL_TOOLS.filter( ( tool ) => ! denied.tools.includes( tool ) )
		: [];
}

/** What a bot may use: one of the shortcuts, or each tool by itself, with those of its sites. */
export function useBotToolsField( policy: unknown, sites: SiteDetails[], disabled: boolean ) {
	const id = useId();
	const [ search, setSearch ] = useState( '' );
	// Limits this list can't show, such as ones that name what a bot can't use, stay until changed.
	const [ picked, setPicked ] = useState< Picked | undefined >(
		() =>
			getBotToolAccess( policy ) ??
			listPolicyTools( policy )?.filter( ( name ) => name !== 'Skill' )
	);
	const [ changed, setChanged ] = useState( false );
	const pick = ( next: Picked ) => {
		setPicked( next );
		setChanged( true );
	};
	const tools = Array.isArray( picked ) ? picked : undefined;
	const { abilities, isLoading, isError } = useSiteAbilities( sites, !! tools );
	const has = ( choice: { tools: string[] } ) =>
		!! tools && choice.tools.every( ( tool ) => tools.includes( tool ) );
	const toggle = ( names: string[], checked: boolean ) => {
		const kept = ( tools ?? [] ).filter( ( tool ) => ! names.includes( tool ) );
		// A tool two choices share stays while the other has it.
		const shared = CHOICES.filter( ( choice ) => choice.tools !== names && has( choice ) ).flatMap(
			( choice ) => choice.tools
		);
		pick( [ ...new Set( [ ...kept, ...shared, ...( checked ? names : [] ) ] ) ] );
	};
	const labels = getChoiceLabels();
	const query = search.trim().toLocaleLowerCase();
	const matches = ( ...texts: string[] ) =>
		texts.some( ( text ) => text.toLocaleLowerCase().includes( query ) );
	const covered = [
		...CHOICES.filter( has ).flatMap( ( choice ) => choice.tools ),
		...abilities.map( ( { name } ) => name ),
	];
	const groups = [
		...Object.entries( getGroupLabels() ).map( ( [ group, title ] ) => ( {
			title,
			items: CHOICES.filter( ( choice ) => choice.group === group ).map( ( choice ) => ( {
				...choice,
				label: labels[ choice.id ],
				details: '',
				checked: has( choice ),
			} ) ),
		} ) ),
		...[ ...new Set( abilities.map( ( { category } ) => category ) ) ]
			.sort()
			.map( ( category ) => ( {
				title: sprintf(
					/* translators: %s: what a site's tools are about, such as "Events". */
					__( 'On your sites: %s' ),
					category
				),
				items: abilities
					.filter( ( ability ) => ability.category === category )
					.map( ( { name, label, description } ) => ( {
						id: name,
						label,
						details: description,
						tools: [ name ],
						anything: false,
						checked: !! tools?.includes( name ),
					} ) ),
			} ) ),
		{
			// Named elsewhere, or a tool of a site that isn't running.
			title: __( 'Other tools' ),
			items: ( tools ?? [] )
				.filter( ( tool ) => ! covered.includes( tool ) )
				.map( ( tool ) => ( {
					id: tool,
					label: tool,
					details: '',
					tools: [ tool ],
					anything: false,
					checked: true,
				} ) ),
		},
	]
		.map( ( { title, items } ) => ( {
			title,
			items: items.filter( ( item ) => matches( title, item.label, item.details, ...item.tools ) ),
		} ) )
		.filter( ( { items } ) => items.length );
	const canDoAnything = CHOICES.some( ( choice ) => choice.anything && has( choice ) );
	return {
		// Only what was changed is saved.
		tools: changed ? picked : undefined,
		field: (
			<>
				<Field orientation="horizontal">
					<FieldTitle>{ __( 'Tools' ) }</FieldTitle>
					<SettingsSelect
						label={ __( 'Tools' ) }
						value={ typeof picked === 'string' ? picked : 'custom' }
						options={ getAccessOptions() }
						disabled={ disabled }
						onChange={ ( value ) =>
							pick( value === 'custom' ? getStartingTools( picked, policy ) : value )
						}
					/>
				</Field>
				{ tools && (
					<Field role="group" aria-label={ __( 'Tools it can use' ) }>
						<Input
							type="search"
							aria-label={ __( 'Search tools' ) }
							placeholder={ __( 'Search tools' ) }
							value={ search }
							onChange={ ( event ) => setSearch( event.target.value ) }
							onKeyDown={ ( event ) => event.key === 'Enter' && event.preventDefault() }
						/>
						<div className={ styles.botTools }>
							{ groups.map( ( { title, items } ) => (
								<div
									key={ title }
									role="group"
									aria-label={ title }
									className={ styles.botToolGroup }
								>
									<FieldDescription>{ title }</FieldDescription>
									{ items.map( ( item ) => (
										<Field key={ item.id } orientation="horizontal">
											<Checkbox
												id={ `${ id }-${ item.id }` }
												checked={ item.checked }
												disabled={ disabled }
												onCheckedChange={ ( checked ) => toggle( item.tools, checked ) }
											/>
											<FieldContent>
												<FieldLabel htmlFor={ `${ id }-${ item.id }` }>{ item.label }</FieldLabel>
												{ item.id.includes( '/' ) && item.label !== item.id && (
													<FieldDescription>{ item.id }</FieldDescription>
												) }
											</FieldContent>
											{ item.anything && <Badge>{ __( 'Full access' ) }</Badge> }
										</Field>
									) ) }
								</div>
							) ) }
							{ ! groups.length && <FieldDescription>{ __( 'No tools match' ) }</FieldDescription> }
						</div>
						{ isLoading ? (
							<FieldDescription role="status">
								{ __( 'Looking for the tools on your sites…' ) }
							</FieldDescription>
						) : isError ? (
							<FieldDescription role="status">
								{ __( 'Couldn’t read the tools of every site.' ) }
							</FieldDescription>
						) : (
							sites.some( ( { running } ) => ! running ) && (
								<FieldDescription>
									{ __( 'Start a site to see the tools it and its plugins have.' ) }
								</FieldDescription>
							)
						) }
						{ canDoAnything && (
							<FieldDescription role="status">
								{ __(
									'A bot with a full access tool can do anything on this computer, whatever else you leave out.'
								) }
							</FieldDescription>
						) }
					</Field>
				) }
			</>
		),
	};
}
