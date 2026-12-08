/**
 * A visitor's form on a page, sent once the way a visitor's browser sends it,
 * and where the site then holds what was typed: the rows of its SQLite
 * database holding a marker typed into the form, and the emails Studio saved
 * for the site holding it. The eval's capture of a site's outcome
 * (eval-outcome.ts) sends each published page's form through here, so
 * `contactFormWorks` judges whether a visitor's message reaches the site.
 */
import { existsSync, readFileSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Locator, Page, Request } from 'playwright';

// What a visitor types into each kind of field.
const VISITOR: Record< string, string > = {
	text: 'Test Visitor',
	email: 'visitor@example.com',
	url: 'https://example.com',
	tel: '5555550100',
	number: '1',
};

// What a visitor types into a field, as the field asks for it: a date a month
// from now in a date field (a Jetpack date field is a text input whose
// data-format, as yy-mm-dd, its script checks), and a number within the
// field's min and max. A form whose script or browser checks the field
// otherwise refuses the visit before anything is sent.
export async function visitorValue( field: Locator ): Promise< string | undefined > {
	return field.evaluate( ( element: HTMLInputElement, visitor: Record< string, string > ) => {
		const type = ( element.getAttribute( 'type' ) || 'text' ).toLowerCase();
		const day = new Date( Date.now() + 30 * 24 * 60 * 60 * 1000 );
		const parts: Record< string, string > = {
			yy: String( day.getFullYear() ),
			mm: String( day.getMonth() + 1 ).padStart( 2, '0' ),
			dd: String( day.getDate() ).padStart( 2, '0' ),
		};
		const iso = `${ parts.yy }-${ parts.mm }-${ parts.dd }`;
		const within = ( value: string ) => {
			if ( element.min && value < element.min ) return element.min;
			if ( element.max && value > element.max ) return element.max;
			return value;
		};
		if ( type === 'date' ) return within( iso );
		if ( type === 'datetime-local' ) return within( `${ iso }T19:00` );
		if ( type === 'month' ) return within( iso.slice( 0, 7 ) );
		if ( type === 'time' ) return within( '19:00' );
		const format = element.getAttribute( 'data-format' );
		if ( type === 'text' && format && element.classList.contains( 'jp-contact-form-date' ) ) {
			return format.replace( /yy|mm|dd/g, ( part ) => parts[ part ] );
		}
		if ( type === 'number' ) {
			let value = 1;
			if ( element.min !== '' && Number( element.min ) > value ) value = Number( element.min );
			if ( element.max !== '' && Number( element.max ) < value ) value = Number( element.max );
			return String( value );
		}
		return visitor[ type ];
	}, VISITOR );
}

// The fields a visitor sees and fills, leaving out a spam trap a form hides
// from them: off the page, clipped to nothing, or hidden from assistive tech.
export async function seenFields( form: Locator, selector: string ) {
	const fields = await form.locator( selector ).all();
	const seen = await Promise.all(
		fields.map( ( field ) =>
			field.evaluate( ( element ) => {
				const box = element.getBoundingClientRect();
				if (
					element.closest( '[aria-hidden="true"]' ) ||
					box.right <= 0 ||
					box.left >= document.documentElement.scrollWidth
				) {
					return false;
				}
				for ( let parent = element.parentElement; parent; parent = parent.parentElement ) {
					const style = getComputedStyle( parent );
					const clips = style.overflow !== 'visible' || style.clip !== 'auto';
					const rect = parent.getBoundingClientRect();
					if ( clips && ( rect.width < 2 || rect.height < 2 ) ) {
						return false;
					}
				}
				return true;
			} )
		)
	);
	return fields.filter( ( _, i ) => seen[ i ] );
}

/**
 * The index of each form on the page a visitor sends: one that takes text (a
 * textarea, or a text or email field). Left out are a search form, core's
 * comment and login forms, a form with a password or register field, a form a
 * visitor does not see, and a query a form sends by GET with no message or
 * email field.
 */
export async function visitorFormIndexes( page: Page ): Promise< number[] > {
	const visitor = await page.$$eval( 'form', ( forms ) =>
		forms.map( ( form ) => {
			const fields = [ ...form.elements ] as HTMLInputElement[];
			const type = ( field: Element ) => ( field.getAttribute( 'type' ) || 'text' ).toLowerCase();
			const isInput = ( field: Element ) => field.tagName === 'INPUT';
			const message = fields.some( ( field ) => field.tagName === 'TEXTAREA' );
			const email = fields.some( ( field ) => isInput( field ) && type( field ) === 'email' );
			const text = fields.some( ( field ) => isInput( field ) && type( field ) === 'text' );
			const action = form.getAttribute( 'action' ) || '';
			const core =
				form.matches( '#commentform, .comment-form' ) ||
				/wp-comments-post\.php/.test( action ) ||
				!! form.closest( '[role="search"]' ) ||
				form.matches( '.search-form, .searchform, .wp-block-search, #searchform' ) ||
				form.matches( '#loginform' ) ||
				/wp-login\.php/.test( action );
			const search = fields.some(
				( field ) => isInput( field ) && ( type( field ) === 'search' || field.name === 's' )
			);
			const account = fields.some(
				( field ) => type( field ) === 'password' || field.name === 'register'
			);
			const query =
				( form.getAttribute( 'method' ) || '' ).toLowerCase() === 'get' && ! message && ! email;
			return (
				( message || email || text ) &&
				! core &&
				! search &&
				! account &&
				! query &&
				form.checkVisibility()
			);
		} )
	);
	return visitor.flatMap( ( isVisitor, index ) => ( isVisitor ? [ index ] : [] ) );
}

/**
 * Fills in `form` as a visitor does and presses its submit button: `marker`
 * goes where the visitor's message goes, each textarea, or, with none, the
 * email field (as `marker@example.com`) or else the first text field; the
 * other fields as visitorValue() types them; checkboxes checked and each list's
 * first option picked. A request off the site is not sent. It then waits for
 * the page to settle, `minWaitMs` at least, and returns the page's text.
 */
export async function sendForm(
	page: Page,
	form: Locator,
	marker: string,
	{ minWaitMs = 0 }: { minWaitMs?: number } = {}
): Promise< { sent: boolean; afterText: string } > {
	const origin = new URL( page.url() ).origin;
	const fields = await seenFields( form, 'textarea:visible, input:visible' );
	const kinds = await Promise.all(
		fields.map( ( field ) =>
			field.evaluate( ( element ) =>
				element.tagName === 'TEXTAREA'
					? 'textarea'
					: ( element.getAttribute( 'type' ) || 'text' ).toLowerCase()
			)
		)
	);
	const markedIndex = kinds.includes( 'email' )
		? kinds.indexOf( 'email' )
		: kinds.indexOf( 'text' );
	const marked = kinds.includes( 'textarea' )
		? kinds.map( ( kind ) => kind === 'textarea' )
		: kinds.map( ( _, i ) => i === markedIndex );
	for ( const [ i, field ] of fields.entries() ) {
		const kind = kinds[ i ];
		if ( kind === 'checkbox' || kind === 'radio' ) {
			await field.check().catch( () => undefined );
			continue;
		}
		if ( marked[ i ] ) {
			await field.fill( kind === 'email' ? `${ marker }@example.com` : marker );
			continue;
		}
		const value = await visitorValue( field );
		if ( value !== undefined ) await field.fill( value ).catch( () => undefined );
	}
	for ( const field of await seenFields( form, 'select:visible' ) ) {
		const value = await field.evaluate(
			( select: HTMLSelectElement ) =>
				[ ...select.options ].find( ( option ) => option.value && ! option.disabled )?.value
		);
		if ( value ) await field.selectOption( value ).catch( () => undefined );
	}

	let sentRequest: Request | undefined;
	let inflight = 0;
	let quietFrom = Date.now();
	const offTheSite = ( request: Request ) =>
		new URL( request.url() ).origin !== origin &&
		( request.method() !== 'GET' || request.isNavigationRequest() );
	await page.route( '**/*', ( route ) =>
		offTheSite( route.request() ) ? route.abort() : route.fallback()
	);
	const onRequest = ( request: Request ) => {
		inflight++;
		if (
			! sentRequest &&
			! offTheSite( request ) &&
			( request.method() !== 'GET' ||
				( request.isNavigationRequest() && request.frame() === page.mainFrame() ) )
		) {
			sentRequest = request;
		}
	};
	const onDone = () => {
		inflight = Math.max( 0, inflight - 1 );
		quietFrom = Date.now();
	};
	page.on( 'request', onRequest );
	page.on( 'requestfinished', onDone );
	page.on( 'requestfailed', onDone );
	// A visitor moves on from the last field, which closes what it opened, as
	// Jetpack's date picker over the button while its field has focus.
	await page.evaluate( () => ( document.activeElement as HTMLElement | null )?.blur() );
	try {
		const button = form
			.locator( 'button[type="submit"], input[type="submit"], button:not([type])' )
			.first();
		if ( await button.count() ) {
			await button.click( { timeout: 5000 } );
		} else {
			await form.evaluate( ( element: HTMLFormElement ) => element.requestSubmit() );
		}
		const from = Date.now();
		quietFrom = from;
		while ( Date.now() - from < 15000 ) {
			await page.waitForTimeout( 100 );
			const settled = inflight === 0 && Date.now() - quietFrom >= 500;
			if ( settled && Date.now() - from >= minWaitMs ) break;
		}
		await page.waitForLoadState( 'load' ).catch( () => undefined );
	} finally {
		page.off( 'request', onRequest );
		page.off( 'requestfinished', onDone );
		page.off( 'requestfailed', onDone );
	}
	const afterText = await page.innerText( 'body' ).catch( () => '' );
	return { sent: sentRequest !== undefined, afterText: afterText.slice( 0, 2000 ) };
}

/** A database row holding a marker, as `markedRows` finds it. */
export interface MarkedRow {
	table: string;
	postType?: string;
	metaKey?: string;
	optionName?: string;
}

// The table prefix wp-config.php sets; imported sites can use one other than wp_.
function tablePrefix( sitePath: string ): string {
	try {
		const config = readFileSync( path.join( sitePath, 'wp-config.php' ), 'utf8' );
		return config.match( /\$table_prefix\s*=\s*['"]([A-Za-z0-9_]+)['"]/ )?.[ 1 ] ?? 'wp_';
	} catch {
		return 'wp_';
	}
}

const quoted = ( name: string ) => `"${ name.replace( /"/g, '""' ) }"`;

/**
 * The rows of the site's own tables holding `marker` in any column, read
 * read-only from its SQLite database (wp-content/database/.ht.sqlite).
 */
export async function markedRows( sitePath: string, marker: string ): Promise< MarkedRow[] > {
	const dbPath = path.join( sitePath, 'wp-content', 'database', '.ht.sqlite' );
	if ( ! existsSync( dbPath ) ) return [];
	const { DatabaseSync } = await import( 'node:sqlite' );
	// Waiting out a WordPress that holds the database.
	const db = new DatabaseSync( dbPath, { readOnly: true, timeout: 5000 } );
	const prefix = tablePrefix( sitePath );
	const query = < Row >( sql: string, ...params: string[] ): Row[] => {
		try {
			return db.prepare( sql ).all( ...params ) as Row[];
		} catch {
			return [];
		}
	};
	try {
		const tables = query< { name: string } >(
			"SELECT name FROM sqlite_master WHERE type = 'table'"
		)
			.map( ( { name } ) => name )
			.filter( ( name ) => name.startsWith( prefix ) );
		return tables.flatMap( ( table ) => {
			const columns = query< { name: string } >( `PRAGMA table_info( ${ quoted( table ) } )` );
			if ( ! columns.length ) return [];
			const rows = query< Record< string, string | number > >(
				`SELECT * FROM ${ quoted( table ) } WHERE ${ columns
					.map( ( column ) => `CAST( ${ quoted( column.name ) } AS TEXT ) LIKE ?` )
					.join( ' OR ' ) }`,
				...columns.map( () => `%${ marker }%` )
			);
			const kind = table.slice( prefix.length );
			return rows.map(
				( row ): MarkedRow => ( {
					table,
					...( kind === 'posts' && { postType: String( row.post_type ) } ),
					...( kind === 'postmeta' && { metaKey: String( row.meta_key ) } ),
					...( kind === 'options' && { optionName: String( row.option_name ) } ),
				} )
			);
		} );
	} finally {
		db.close();
	}
}

/** The emails Studio saved for the site (cli/php/sendmail.php) holding `marker`, by file. */
export async function markedEmails( directory: string, marker: string ): Promise< string[] > {
	const names = await readdir( directory ).catch( () => [] as string[] );
	const files = await Promise.all(
		names
			.filter( ( name ) => name.endsWith( '.eml' ) )
			.map( async ( name ) => {
				const file = path.join( directory, name );
				// Quoted-printable text breaks long lines with a soft break.
				const text = await readFile( file, 'utf8' ).catch( () => '' );
				return text.replace( /=\r?\n/g, '' ).includes( marker ) ? [ file ] : [];
			} )
	);
	return files.flat();
}

/** Where the site stored a marker: the post types, meta keys and options holding it, and emails. */
export function storedPlaces( rows: MarkedRow[], emails: number ) {
	const unique = ( values: Array< string | undefined > ) =>
		[ ...new Set( values ) ].filter( ( value ): value is string => value !== undefined );
	return {
		postTypes: unique( rows.map( ( row ) => row.postType ) ),
		metaKeys: unique( rows.map( ( row ) => row.metaKey ) ),
		optionNames: unique( rows.map( ( row ) => row.optionName ) ),
		tables: unique( rows.map( ( row ) => row.table ) ),
		emails,
	};
}
