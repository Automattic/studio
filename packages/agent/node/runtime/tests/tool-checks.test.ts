import { expect, it, vi } from 'vitest';
import { createFakeHost, fakeSite } from '../../tests/fake-host';
import { createWordPressSite } from '../../tests/wordpress-site';
import { AfterChecks, checksSiteChanges } from '../tool-checks';

it( 'skips pi and Studio tools declared read-only', () => {
	for ( const name of [ 'Read', 'Grep', 'Glob', 'Ls' ] ) {
		expect( checksSiteChanges( { name } ) ).toBe( false );
	}
	expect( checksSiteChanges( { name: 'site_info', annotations: { readOnlyHint: true } } ) ).toBe(
		false
	);
	expect( checksSiteChanges( { name: 'Write' } ) ).toBe( true );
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
