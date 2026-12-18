// Every model a run can use: the ones bench.config.json names, then every
// other reasoning model in pi's catalog (the list WordPress Studio's providers
// read), for the makers that have a CLI here. Prices are list prices per
// million tokens.
import { ANTHROPIC_MODELS } from '@earendil-works/pi-ai/providers/anthropic.models';
import { GOOGLE_MODELS } from '@earendil-works/pi-ai/providers/google.models';
import { OPENAI_MODELS } from '@earendil-works/pi-ai/providers/openai.models';

const CATALOGS = { anthropic: ANTHROPIC_MODELS, openai: OPENAI_MODELS, google: GOOGLE_MODELS };

// Models made for one job, or names that move to another model over time.
const NOT_FOR_SITES =
	/(healthcare|cyber|deep-research|robotics|customtools|latest|gemma|-codex$|-\d{8}$)/;

const listOf = ( models ) => ( Array.isArray( models ) ? models : Object.values( models ) );

const shortLabel = ( name ) => name.replace( /^Claude /, '' ).replace( / \(latest\)$/, '' );

export function catalogModels( config ) {
	const known = new Map( Object.values( config.models ).map( ( m ) => [ m.id, m ] ) );
	const models = Object.values( config.models ).map( ( m ) => ( { ...m, preset: true } ) );
	for ( const [ provider, catalog ] of Object.entries( CATALOGS ) ) {
		for ( const m of listOf( catalog ) ) {
			if ( known.has( m.id ) || ! m.reasoning || ! m.input?.includes( 'text' ) ) continue;
			if ( NOT_FOR_SITES.test( m.id ) ) continue;
			models.push( {
				key: m.id,
				id: m.id,
				label: shortLabel( m.name ?? m.id ),
				provider,
				prices: {
					input: m.cost?.input ?? 0,
					cacheRead: m.cost?.cacheRead ?? m.cost?.input ?? 0,
					cacheWrite: m.cost?.cacheWrite || m.cost?.input || 0,
					output: m.cost?.output ?? 0,
				},
				preset: false,
			} );
		}
	}
	return models;
}

// A model by its bench.config.json key (`opus`) or any catalog id (`claude-sonnet-5-5`).
export function findModel( name, config, models = catalogModels( config ) ) {
	return models.find( ( m ) => m.key === name || m.id === name ) ?? null;
}
