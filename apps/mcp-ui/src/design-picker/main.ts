import { App } from '@modelcontextprotocol/ext-apps';
import './index.css';

// The MCP App that shows present_design_options' previews under the tool call; a click sends
// the pick as the user's message.

interface Option {
	label: string;
	description: string;
	image?: string;
}

interface Options {
	question?: string;
	options: Option[];
}

interface Block {
	type: string;
	text?: string;
	data?: string;
	mimeType?: string;
}

interface Result {
	_meta?: Record< string, unknown >;
	options?: unknown;
	content?: Block[];
}

// Codex hands the tool result over wrapped as JSON text. Hosts that drop `_meta` still pass
// the options as JSON text, without their previews.
function optionsFrom( result: Result | null | undefined ): Options | null {
	if ( ! result ) {
		return null;
	}
	if ( Array.isArray( result._meta?.options ) ) {
		return result._meta as unknown as Options;
	}
	if ( Array.isArray( result.options ) ) {
		return result as Options;
	}
	for ( const block of result.content ?? [] ) {
		if ( block.type !== 'text' || ! block.text ) {
			continue;
		}
		try {
			const found = optionsFrom( JSON.parse( block.text ) );
			if ( found ) {
				return found;
			}
		} catch {
			// Plain text, not a wrapped result.
		}
	}
	return null;
}

const app = new App( { name: 'studio-design-picker', version: '1.0.0' } );
const say = ( text: string ) =>
	app.sendMessage( { role: 'user', content: [ { type: 'text', text } ] } );
const element = < T extends HTMLElement >( id: string ) => document.getElementById( id ) as T;

function render( data: Options, grid: Block | undefined ) {
	document.body.hidden = false;
	element( 'question' ).textContent = data.question ?? '';
	const gridImage = element< HTMLImageElement >( 'grid' );
	gridImage.hidden = ! grid;
	if ( grid ) {
		gridImage.src = `data:${ grid.mimeType };base64,${ grid.data }`;
	}
	const list = element( 'options' );
	list.replaceChildren();
	data.options.forEach( ( option, index ) => {
		const button = document.createElement( 'button' );
		if ( option.image ) {
			const image = document.createElement( 'img' );
			image.src = option.image;
			image.alt = '';
			button.append( image );
		}
		const name = document.createElement( 'strong' );
		name.textContent = `${ index + 1 }. ${ option.label }`;
		const description = document.createElement( 'small' );
		description.textContent = option.description;
		const label = document.createElement( 'span' );
		label.append( name, document.createElement( 'br' ), description );
		button.append( label );
		button.addEventListener( 'click', () => {
			list
				.querySelectorAll( 'button' )
				.forEach( ( other ) => other.setAttribute( 'aria-pressed', 'false' ) );
			button.setAttribute( 'aria-pressed', 'true' );
			void say( `I pick option ${ index + 1 }: ${ option.label }` );
		} );
		list.append( button );
	} );
}

element( 'other' ).addEventListener( 'click', () => void say( 'Show other options' ) );

app.ontoolresult = ( result ) => {
	const data = optionsFrom( result as Result );
	if ( ! data ) {
		return;
	}
	// Options without their own preview share the grid image.
	const grid = data.options.every( ( option ) => option.image )
		? undefined
		: ( result.content as Block[] ).find( ( block ) => block.type === 'image' );
	render( data, grid );
};

void app.connect();
