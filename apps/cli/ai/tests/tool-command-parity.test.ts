// Each agent tool that runs a CLI command offers every option the command offers, or says here
// why it leaves it out. A new command option fails this test until it is added to the tool, with
// a description written for agents, or to `leftOut` with the reason.
import { createPreviewTool } from '@studio/agent/node/tools/create-preview';
import { createSiteTool } from '@studio/agent/node/tools/create-site';
import { deletePreviewTool } from '@studio/agent/node/tools/delete-preview';
import { copySiteTool } from '@studio/agent/node/tools/copy-site';
import { deleteSiteTool } from '@studio/agent/node/tools/delete-site';
import { exportSiteTool } from '@studio/agent/node/tools/export-site';
import { importSiteTool } from '@studio/agent/node/tools/import-site';
import { listPreviewsTool } from '@studio/agent/node/tools/list-previews';
import { listSitesTool } from '@studio/agent/node/tools/list-sites';
import { pullSiteTool } from '@studio/agent/node/tools/pull-site';
import { pushSiteTool } from '@studio/agent/node/tools/push-site';
import { setSiteTool } from '@studio/agent/node/tools/set-site';
import { getSiteInfoTool } from '@studio/agent/node/tools/site-info';
import { startSiteTool } from '@studio/agent/node/tools/start-site';
import { stopSiteTool } from '@studio/agent/node/tools/stop-site';
import { updatePreviewTool } from '@studio/agent/node/tools/update-preview';
import yargs from 'yargs';
import { registerCommand as registerSiteSet } from 'cli/commands/config/set';
import { registerCommand as registerSiteCopy } from 'cli/commands/site/copy.command';
import { registerCommand as registerExport } from 'cli/commands/export.command';
import { registerCommand as registerImport } from 'cli/commands/import.command';
import { registerCommand as registerPreviewCreate } from 'cli/commands/preview/create';
import { registerCommand as registerPreviewDelete } from 'cli/commands/preview/delete';
import { registerCommand as registerPreviewList } from 'cli/commands/preview/list';
import { registerCommand as registerPreviewUpdate } from 'cli/commands/preview/update';
import { registerCommand as registerPull } from 'cli/commands/pull.command';
import { registerCommand as registerPush } from 'cli/commands/push.command';
import { registerCommand as registerSiteCreate } from 'cli/commands/site/create.command';
import { registerCommand as registerSiteDelete } from 'cli/commands/site/delete.command';
import { registerCommand as registerSiteList } from 'cli/commands/site/list.command';
import { registerCommand as registerSiteStart } from 'cli/commands/site/start.command';
import { registerCommand as registerSiteStatus } from 'cli/commands/site/status.command';
import { registerCommand as registerSiteStop } from 'cli/commands/site/stop.command';

interface Parity {
	tool: { name: string; parameters: unknown };
	register: ( yargs: never ) => unknown;
	// The tool's name for an option, where it isn't the option in camelCase.
	renamed?: Record< string, string >;
	// Options, or `option=choice` for one choice, the tool leaves out, each with the reason.
	leftOut?: Record< string, string >;
}

const TERMINAL_OUTPUT = 'Formats output for a terminal; the tool returns structured results.';
const CONFIRMED_BY_CARD =
	'The tool asks the user to confirm with a card that says what will change.';
const PASSWORD =
	'A password the user types into the chat ends up in its history. The tool generates one and returns it, and the user can change it in wp-admin.';
const NOT_YET = 'Not on the tool yet.';
const MYSQL_SERVER =
	'The MySQL connection needs a password, which would end up in the chat. The user picks MySQL in Add site or the terminal.';

const parities: Parity[] = [
	{
		tool: createSiteTool,
		register: registerSiteCreate,
		renamed: { wp: 'wpVersion', php: 'phpVersion' },
		leftOut: {
			from: 'A static import can run for 20 minutes or more and ends with a follow-up command; the liberate skill runs it in the terminal.',
			'keep-source': 'Only for `--from`.',
			'static-site-importer-url': 'Only for `--from`.',
			'static-site-importer-path': 'Only for `--from`.',
			'admin-password': PASSWORD,
			'db-name': MYSQL_SERVER,
			'db-host': MYSQL_SERVER,
			'db-user': MYSQL_SERVER,
			'db-password': MYSQL_SERVER,
			start: 'Everything an agent does next expects the new site running.',
			'skip-browser': 'The tool never opens a browser.',
			'skip-log-details': 'The tool returns the details instead of printing them.',
		},
	},
	{
		tool: setSiteTool,
		register: registerSiteSet,
		renamed: { wp: 'wpVersion', php: 'phpVersion' },
		leftOut: { 'admin-password': PASSWORD },
	},
	{
		tool: startSiteTool,
		register: registerSiteStart,
		leftOut: {
			'skip-browser': 'The tool never opens a browser.',
			'skip-log-details': 'The tool returns the details instead of printing them.',
		},
	},
	{
		tool: stopSiteTool,
		register: registerSiteStop,
		leftOut: { all: 'The tool stops the one site the chat works on.' },
	},
	{
		tool: deleteSiteTool,
		register: registerSiteDelete,
		renamed: { sites: 'nameOrPath', files: 'deleteFiles' },
		leftOut: { 'dry-run': CONFIRMED_BY_CARD, format: TERMINAL_OUTPUT },
	},
	{ tool: copySiteTool, register: registerSiteCopy },
	{ tool: listSitesTool, register: registerSiteList, leftOut: { format: TERMINAL_OUTPUT } },
	{ tool: getSiteInfoTool, register: registerSiteStatus, leftOut: { format: TERMINAL_OUTPUT } },
	{ tool: importSiteTool, register: registerImport },
	{ tool: exportSiteTool, register: registerExport, leftOut: { 'mode=content': NOT_YET } },
	{
		tool: pushSiteTool,
		register: registerPush,
		leftOut: { 'include-only': NOT_YET, 'dry-run': CONFIRMED_BY_CARD },
	},
	{ tool: pullSiteTool, register: registerPull, leftOut: { 'dry-run': CONFIRMED_BY_CARD } },
	{
		tool: createPreviewTool,
		register: registerPreviewCreate,
		leftOut: { name: NOT_YET, 'live-site': NOT_YET },
	},
	{
		tool: updatePreviewTool,
		register: registerPreviewUpdate,
		leftOut: { 'live-site': NOT_YET },
	},
	{
		tool: listPreviewsTool,
		register: registerPreviewList,
		leftOut: {
			format: TERMINAL_OUTPUT,
			all: 'The tool lists the previews of the one site the chat works on.',
		},
	},
	{
		tool: deletePreviewTool,
		register: registerPreviewDelete,
		leftOut: { all: 'The tool deletes one preview at a time.' },
	},
];

interface JsonSchema {
	properties: Record< string, { enum?: unknown[]; anyOf?: Array< { const?: unknown } > } >;
}

// The options and choices a command shows its users. Hidden options are the plumbing the
// Studio apps pass, not choices a person makes.
async function commandOptions( register: Parity[ 'register' ] ) {
	let builder: ( yargs: unknown ) => unknown = ( options ) => options;
	register( {
		command: ( definition: { builder?: typeof builder } ) => {
			builder = definition.builder ?? builder;
		},
	} as never );
	// yargs has `getOptions` on every instance but leaves it out of its types.
	const parser = ( await builder( yargs( [] ) ) ) as {
		getOptions(): {
			key: Record< string, unknown >;
			alias: Record< string, string[] >;
			choices: Record< string, unknown[] >;
			hiddenOptions: string[];
		};
	};
	const { key, alias, choices, hiddenOptions } = parser.getOptions();
	const aliases = new Set( Object.values( alias ).flat() );
	const names = Object.keys( key ).filter(
		( name ) =>
			! aliases.has( name ) &&
			! hiddenOptions.includes( name ) &&
			! [ 'help', 'version' ].includes( name )
	);
	return names.map( ( name ) => ( { name, choices: ( choices[ name ] ?? [] ).map( String ) } ) );
}

const camelCase = ( name: string ) =>
	name.replace( /-(\w)/g, ( _, letter ) => letter.toUpperCase() );

describe.each( parities.map( ( parity ) => [ parity.tool.name, parity ] as const ) )(
	'%s',
	( _name, { tool, register, renamed = {}, leftOut = {} } ) => {
		it( 'offers every option its command offers, or says why not', async () => {
			const params = ( tool.parameters as JsonSchema ).properties;
			const problems: string[] = [];
			for ( const option of await commandOptions( register ) ) {
				const param = params[ renamed[ option.name ] ?? camelCase( option.name ) ];
				if ( option.name in leftOut ) {
					if ( param ) problems.push( `--${ option.name } is on the tool: take it off leftOut` );
					continue;
				}
				if ( ! param ) {
					problems.push( `--${ option.name } has no parameter and no reason in leftOut` );
					continue;
				}
				const offered = ( param.enum ?? param.anyOf?.map( ( choice ) => choice.const ) ?? [] ).map(
					String
				);
				if ( ! offered.length ) continue;
				for ( const choice of option.choices ) {
					const key = `${ option.name }=${ choice }`;
					if ( offered.includes( choice ) === key in leftOut ) {
						problems.push(
							key in leftOut
								? `--${ key } is on the tool: take it off leftOut`
								: `--${ key } is not on the tool and has no reason in leftOut`
						);
					}
				}
			}
			expect( problems ).toEqual( [] );
		} );

		it( 'names only options its command still has', async () => {
			const options = await commandOptions( register );
			const stale = Object.keys( leftOut ).filter( ( key ) => {
				const [ name, choice ] = key.split( '=' );
				const option = options.find( ( candidate ) => candidate.name === name );
				return ! option || ( choice !== undefined && ! option.choices.includes( choice ) );
			} );
			expect( stale ).toEqual( [] );
		} );
	}
);
