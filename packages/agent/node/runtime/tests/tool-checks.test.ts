import { getFileToolPrompt } from '@studio/agent/core/file-tool-prompts';
import { expect, it, vi } from 'vitest';
import { createFakeHost, fakeSite } from '../../tests/fake-host';
import { createWordPressSite } from '../../tests/wordpress-site';
import { AfterChecks, checksSiteChanges } from '../tool-checks';

it( 'checks the calls that can change a site, and any shell command', () => {
	const readsOnly = ( { command }: { command: string } ) => command === 'option get home';
	for ( const [ tool, params, checked ] of [
		[ { name: 'Read', ...getFileToolPrompt( 'Read' ) }, {}, false ],
		[ { name: 'site_info', annotations: { readOnlyHint: true } }, {}, false ],
		[ { name: 'wp_cli', readsOnly }, { command: 'option get home' }, false ],
		[ { name: 'wp_cli', readsOnly }, { command: 'option update home x' }, true ],
		[ { name: 'Write' }, {}, true ],
		[ { name: 'Bash', ...getFileToolPrompt( 'Bash' ) }, { command: 'wp post delete 1' }, true ],
	] as const ) {
		expect( checksSiteChanges( tool, params ), JSON.stringify( [ tool, params ] ) ).toBe( checked );
	}
} );

it( 'keeps findings on the call that changed the named site when writes overlap', async () => {
	const site = createWordPressSite();
	const other = createWordPressSite();
	try {
		const host = createFakeHost();
		vi.mocked( host.sites.resolve ).mockResolvedValue( { ...fakeSite, path: site.root } );
		const checks = new AfterChecks( host );
		const first = vi.fn();
		const second = vi.fn();
		await Promise.all( [
			checks.run(
				'wp_cli',
				{ nameOrPath: site.root },
				{ surface: 'mcp', activeSitePath: other.root, onNotes: first },
				async () => {
					site.setPostStatus( 5, 'draft' );
					other.setPostStatus( 3, 'trash' );
				}
			),
			checks.run(
				'wp_cli',
				{ nameOrPath: site.root },
				{ surface: 'mcp', onNotes: second },
				async () => {
					site.setPostStatus( 5, 'publish' );
				}
			),
		] );
		expect( first ).toHaveBeenCalledWith( [ expect.stringContaining( 'which is a draft' ) ] );
		expect( second ).toHaveBeenCalledWith( [] );
		expect( host.sites.findByFolder ).not.toHaveBeenCalledWith( other.root );
	} finally {
		site.remove();
		other.remove();
	}
} );
