import crypto from 'node:crypto';
import { parseToolPolicy } from '@studio/common/sites/bot-tools';
import type { SiteBotTool } from '@studio/agent/core/system-prompt';
import type { SiteAbility } from '@studio/common/sites/site-abilities';

// The abilities a bot's policy names, as the tools the model gets.

// As many characters as every provider takes in a tool's name.
const MAX_NAME = 64;

/** The abilities a policy allows by name. */
export function listPolicyAbilities( toolPolicy: unknown ): string[] {
	const policy = parseToolPolicy( toolPolicy );
	return policy?.mode === 'allow' ? policy.tools.filter( ( name ) => name.includes( '/' ) ) : [];
}

// WordPress's own name for it as a function.
function getToolName( ability: string ): string {
	const name = `wpab__${ ability.replace( /\//g, '__' ) }`;
	return name.length <= MAX_NAME
		? name
		: `${ name.slice( 0, MAX_NAME - 9 ) }_${ crypto
				.createHash( 'sha256' )
				.update( ability )
				.digest( 'hex' )
				.slice( 0, 8 ) }`;
}

const isObject = ( value: unknown ): value is Record< string, unknown > =>
	typeof value === 'object' && value !== null && ! Array.isArray( value );

// WordPress reads schemas more loosely than the providers, which refuse the whole request for one
// they can't read: PHP writes an empty object as a list, and `required` can be on the property.
function toStrictSchema( schema: unknown ): unknown {
	if ( Array.isArray( schema ) ) {
		return schema.map( toStrictSchema );
	}
	if ( ! isObject( schema ) ) {
		return schema;
	}
	const strict: Record< string, unknown > = { ...schema };
	for ( const key of [ 'items', 'additionalProperties', 'anyOf', 'oneOf', 'allOf' ] ) {
		if ( key in strict ) {
			strict[ key ] = toStrictSchema( strict[ key ] );
		}
	}
	if ( 'properties' in strict ) {
		const properties = Object.entries( isObject( strict.properties ) ? strict.properties : {} );
		strict.properties = Object.fromEntries(
			properties.map( ( [ name, property ] ) => [ name, toStrictSchema( property ) ] )
		);
		strict.required = [
			...( Array.isArray( schema.required ) ? schema.required : [] ),
			...properties.flatMap( ( [ name, property ] ) =>
				isObject( property ) && property.required === true ? [ name ] : []
			),
		];
	}
	if ( ! Array.isArray( strict.required ) || ! strict.required.length ) {
		delete strict.required;
	}
	return strict;
}

// A tool takes an object, and an ability can take anything: that goes in the object, as `input`.
function toParameters( input: unknown ): { parameters: Record< string, unknown >; wraps: boolean } {
	const schema = toStrictSchema( input );
	if ( ! isObject( schema ) || ! Object.keys( schema ).length ) {
		return { parameters: { type: 'object', properties: {} }, wraps: false };
	}
	const isPlainObject =
		[ schema.type ?? 'object' ].flat().includes( 'object' ) &&
		! [ 'anyOf', 'oneOf', 'allOf' ].some( ( key ) => key in schema );
	return isPlainObject
		? { parameters: { properties: {}, ...schema, type: 'object' }, wraps: false }
		: { parameters: { type: 'object', properties: { input: schema } }, wraps: true };
}

/** The tools for the abilities named, of those the site has, and what runs each. */
export function createAbilityTools( abilities: SiteAbility[], names: string[] ) {
	const chosen = abilities
		.filter( ( { name } ) => names.includes( name ) )
		.map( ( ability ) => ( { ability, ...toParameters( ability.input ) } ) );
	const tools: SiteBotTool[] = chosen.map(
		( { ability: { name, label, description, readonly }, parameters } ) => ( {
			name: getToolName( name ),
			ability: name,
			label,
			description,
			parameters,
			readonly,
		} )
	);
	return {
		tools,
		/** The ability a tool runs, and its input. */
		resolve( tool: string, parameters: Record< string, unknown > ) {
			const found = chosen.find( ( { ability } ) => getToolName( ability.name ) === tool );
			if ( ! found ) {
				throw new Error( `The site has no tool “${ tool }”.` );
			}
			return { ability: found.ability.name, input: found.wraps ? parameters.input : parameters };
		},
	};
}
