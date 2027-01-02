/* global studioHostTest */
( () => {
	const KB = 1024;
	const MB = 1024 * KB;
	const IMPORT_ROWS = 10000;
	const { env, home, plugin, token } = studioHostTest;
	const byId = ( id ) => document.getElementById( `studio-host-test-${ id }` );

	// On the address wp-admin is open on, so that the browser lets the page read the answers.
	const base = new URL( new URL( home ).pathname, location.origin );

	function address( params, path = '' ) {
		const url = new URL( path, base );
		url.search = new URLSearchParams( params );
		return url;
	}

	// Without cookies, as WordPress Studio has none.
	function post( url, body ) {
		return fetch( url, {
			method: 'POST',
			credentials: 'omit',
			cache: 'no-store',
			signal: AbortSignal.timeout( 200000 ),
			headers: {
				'Content-Type': 'application/octet-stream',
				'X-Studio-Probe': token,
				// Not Basic: a security plugin could count that as a failed sign-in.
				Authorization: 'Studio test',
			},
			body,
		} );
	}

	async function send( action, body, url = address( { [ plugin ]: action } ) ) {
		const response = await post( url, body );
		const text = await response.text();
		let data;
		try {
			data = JSON.parse( text ).studioHostProbe;
		} catch {
			// A page from the host, its firewall or WordPress rather than the plugin.
		}
		if ( response.ok && data ) {
			return data;
		}
		throw new Error(
			data?.refused ??
				data?.error ??
				`a page answered instead of the plugin (HTTP ${ response.status })`
		);
	}

	const run = ( action, input = {} ) => send( action, JSON.stringify( input ) );

	async function echo( body, url ) {
		const data = await send( 'echo', body, url );
		if ( data.bytes !== body.length ) {
			throw new Error( `received ${ data.bytes } of ${ body.length } bytes` );
		}
		return data;
	}

	function randomBytes( length ) {
		const bytes = new Uint8Array( length );
		for ( let i = 0; i < length; i += 64 * KB ) {
			crypto.getRandomValues( bytes.subarray( i, i + 64 * KB ) );
		}
		return bytes;
	}

	async function gzip( text ) {
		const stream = new Blob( [ text ] ).stream().pipeThrough( new CompressionStream( 'gzip' ) );
		return new Uint8Array( await new Response( stream ).arrayBuffer() );
	}

	const speed = ( bytes, start ) =>
		`${ ( bytes / MB / ( ( Date.now() - start ) / 1000 ) ).toFixed( 1 ) } MB/s`;

	// Tries each value until one fails, and says what the last one that worked was.
	async function largest( values, label, attempt ) {
		let value = 0;
		for ( const next of values ) {
			try {
				await attempt( next );
				value = next;
			} catch ( error ) {
				const worked = value ? label( value ) : 'none';
				return { value, detail: `${ worked }, then ${ label( next ) } failed: ${ error.message }` };
			}
		}
		return { value, detail: `at least ${ label( value ) }` };
	}

	const code = '<?php eval( base64_decode( $_POST["a"] ) ); system( "ls" ); ?>\n';
	const sql =
		"DROP TABLE wp_options; INSERT INTO wp_users VALUES (1,'a'); SELECT * FROM wp_users;\n";
	const accepted = async ( body, url ) => {
		await echo( body, url );
		return { ok: true, detail: 'accepted' };
	};
	const encode = ( text ) => new TextEncoder().encode( text );

	// What the tester sees, each with its checks: the name, whether pull and push can't do without it,
	// and the check itself.
	const steps = [
		{
			title: 'Reaching your site',
			checks: [
				[ 'Request through the home page', true, () => accepted( randomBytes( KB ) ) ],
				[
					'Request through ?rest_route=',
					false,
					() => accepted( randomBytes( KB ), address( { rest_route: `/${ plugin }/v1/echo` } ) ),
				],
				[
					'Request through /wp-json/',
					false,
					() => accepted( randomBytes( KB ), address( {}, `wp-json/${ plugin }/v1/echo` ) ),
				],
				[
					'Authorization header arrives',
					false,
					async () => {
						const { authorization } = await echo( randomBytes( KB ) );
						return { ok: authorization, detail: authorization ? 'yes' : 'removed on the way' };
					},
				],
				[
					'Compressed PHP and SQL',
					true,
					async () => accepted( await gzip( ( code + sql ).repeat( 500 ) ) ),
				],
				[ 'Plain PHP', false, () => accepted( encode( code ) ) ],
				[ 'Plain SQL', false, () => accepted( encode( sql ) ) ],
			],
		},
		{
			title: 'Uploading files',
			checks: [
				[
					'Largest request',
					true,
					async () => {
						const { value, detail } = await largest(
							[ 256 * KB, 512 * KB, 900 * KB, 2 * MB, 4 * MB, 8 * MB, 16 * MB ],
							( bytes ) => ( bytes < MB ? `${ bytes / KB } KB` : `${ bytes / MB } MB` ),
							( bytes ) => echo( randomBytes( bytes ) )
						);
						return { ok: value >= 256 * KB, detail };
					},
				],
				[
					'40 pieces of 256 KB in a row',
					true,
					async () => {
						const start = Date.now();
						for ( let i = 1; i <= 40; i++ ) {
							await echo( randomBytes( 256 * KB ) ).catch( ( error ) => {
								throw new Error( `piece ${ i }: ${ error.message }` );
							} );
						}
						return { ok: true, detail: speed( 10 * MB, start ) };
					},
				],
			],
		},
		{
			title: 'Downloading files',
			checks: [
				[
					'16 MB download',
					true,
					async () => {
						const start = Date.now();
						const response = await post(
							address( { [ plugin ]: 'download' } ),
							JSON.stringify( { megabytes: 16 } )
						);
						const { byteLength } = await response.arrayBuffer();
						const ok = response.ok && byteLength === 16 * MB;
						return {
							ok,
							detail: ok
								? speed( byteLength, start )
								: `HTTP ${ response.status }, ${ byteLength } bytes`,
						};
					},
				],
			],
		},
		{
			title: 'Longer tasks',
			hint: 'About a minute',
			checks: [
				[
					'Longest request',
					true,
					async () => {
						// Together, as each only waits.
						const waits = [ 5, 25, 35, 65 ];
						const answers = waits.map( ( seconds ) => run( 'wait', { seconds } ) );
						await Promise.allSettled( answers );
						const { value, detail } = await largest(
							waits,
							( seconds ) => `${ seconds } s`,
							( seconds ) => answers[ waits.indexOf( seconds ) ]
						);
						return { ok: value >= 5, detail };
					},
				],
			],
		},
		{
			title: 'Updating the database',
			checks: [
				[
					'Database import in 5 s steps',
					true,
					async () => {
						let row = 0;
						let seconds = 0;
						let requests = 0;
						while ( row < IMPORT_ROWS ) {
							const step = await run( 'import', { from: row, total: IMPORT_ROWS, seconds: 5 } );
							if ( step.row <= row ) {
								throw new Error( `stuck at row ${ row }` );
							}
							row = step.row;
							seconds += step.seconds;
							requests++;
						}
						const time = seconds.toFixed( 1 );
						return {
							ok: true,
							detail: `${ row } rows of 1 KB in ${ time } s, requests: ${ requests }`,
						};
					},
				],
				[
					'Table swap and undo',
					true,
					async () => {
						const { swapped, undone, ms } = await run( 'swap' );
						return {
							ok: swapped && undone,
							detail: `swapped ${ swapped }, undone ${ undone }, ${ ms } ms`,
						};
					},
				],
				[
					'MySQL 8 collation',
					false,
					async () => {
						const collations = await run( 'collations' );
						const missing = Object.keys( collations ).filter( ( name ) => ! collations[ name ] );
						return {
							ok: ! missing.length,
							detail: missing.length ? `not supported: ${ missing.join( ', ' ) }` : 'supported',
						};
					},
				],
			],
		},
		{
			title: 'Changing themes and plugins',
			checks: [
				[
					'Folder swap in wp-content',
					true,
					async () => {
						const folders = Object.entries( await run( 'files' ) );
						const failed = folders.filter( ( [ , { ok } ] ) => ! ok );
						const works = env.fileMods
							? 'works in every folder'
							: 'works, but the site turns file changes off';
						return {
							ok: ! failed.length && env.fileMods,
							detail:
								failed.map( ( [ name, { error } ] ) => `${ name }: ${ error }` ).join( ' ' ) ||
								works,
						};
					},
				],
				[
					'Private folder in wp-content',
					false,
					async () => {
						const { url } = await run( 'private' );
						const response = await fetch( url, { credentials: 'omit', cache: 'no-store' } );
						const served = ( await response.text() ).includes( plugin );
						return {
							ok: ! served,
							detail: served ? 'served to visitors' : `HTTP ${ response.status }`,
						};
					},
				],
			],
		},
		{
			title: 'Checking the site after a change',
			checks: [
				[
					'Site opens its own home page',
					true,
					async () => {
						const { status, error, ms } = await run( 'loopback' );
						return { ok: status === 200, detail: error || `HTTP ${ status }, ${ ms } ms` };
					},
				],
			],
		},
	];

	const keepOpen = ( event ) => event.preventDefault();

	function show( stage ) {
		const stages = [ 'host', 'test', 'send' ];
		for ( const name of stages ) {
			byId( name ).hidden = name !== stage;
			const item = byId( `stage-${ name }` );
			item.classList.toggle( 'is-done', stages.indexOf( name ) < stages.indexOf( stage ) );
			item.toggleAttribute( 'aria-current', name === stage );
		}
		byId( stage ).querySelector( 'h1' ).focus();
	}

	function setState( row, state, text ) {
		row.dataset.state = state;
		row.querySelector( 'small' ).textContent = text;
	}

	async function runChecks() {
		const rows = steps.map( ( { title } ) => {
			const row = document.createElement( 'li' );
			row.append( title, document.createElement( 'small' ) );
			row.dataset.state = 'waiting';
			byId( 'steps' ).append( row );
			return row;
		} );
		const results = [];
		for ( const [ index, { hint, checks } ] of steps.entries() ) {
			setState( rows[ index ], 'running', hint ?? 'Checking…' );
			let good = true;
			for ( const [ name, needed, check ] of checks ) {
				const { ok, detail } = await check().catch( ( { message } ) => ( {
					ok: false,
					detail: message,
				} ) );
				results.push( { name, needed, ok, detail } );
				good &&= ok || ! needed;
				const row = byId( 'details' ).insertRow();
				for ( const text of [ name, ok ? 'Yes' : 'No', detail ] ) {
					row.insertCell().textContent = text;
				}
			}
			setState( rows[ index ], good ? 'good' : 'limited', good ? 'Works' : 'Limited' );
		}
		return results;
	}

	byId( 'form' ).addEventListener( 'submit', async ( event ) => {
		event.preventDefault();
		const host = byId( 'name' ).value.trim();
		show( 'test' );
		window.addEventListener( 'beforeunload', keepOpen );
		const checks = await runChecks();
		const left = await run( 'cleanup' ).then(
			( data ) => data.left,
			() => null
		);
		window.removeEventListener( 'beforeunload', keepOpen );

		const result = {
			host,
			url: home,
			date: new Date().toISOString(),
			browser: navigator.userAgent,
			env,
			checks,
			left,
		};
		const file = new Blob( [ JSON.stringify( result, null, '\t' ) ], { type: 'application/json' } );
		byId( 'download' ).href = URL.createObjectURL( file );
		byId( 'download' ).download = `host-test-${ host.replace( /[^\w.-]+/g, '-' ) }.json`;
		byId( 'outcome' ).textContent = checks.some( ( { needed, ok } ) => needed && ! ok )
			? 'Your host limits some of what we tried. That is just as useful to know.'
			: 'Your host allows everything we need.';
		byId( 'summary' ).append( byId( 'steps' ) );
		show( 'send' );
	} );

	// Removing the plugin loses the results, so it waits for the download.
	byId( 'download' ).addEventListener( 'click', () => {
		byId( 'download' ).classList.remove( 'button-primary' );
		byId( 'remove' ).classList.add( 'button-primary' );
		byId( 'remove' ).disabled = false;
	} );
} )();
