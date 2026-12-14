import { describe, expect, it } from 'vitest';
import { sanitizeWxr } from 'cli/lib/blueprint-export';

describe( 'sanitizeWxr', () => {
	it( 'leaves out the authors and the local site address', () => {
		const wxr = `<channel>
	<wp:base_site_url>http://localhost:8889</wp:base_site_url>
	<wp:author><wp:author_login><![CDATA[admin]]></wp:author_login><wp:author_email><![CDATA[me@example.com]]></wp:author_email></wp:author>
	<item>
		<dc:creator><![CDATA[admin]]></dc:creator>
		<content:encoded><![CDATA[<img src="http://localhost:8889/wp-content/uploads/a.webp"/>]]></content:encoded>
	</item>
</channel>`;

		const sanitized = sanitizeWxr( wxr, [ 'http://localhost:8889' ] );

		expect( sanitized ).not.toMatch( /admin|me@example\.com|localhost/ );
		expect( sanitized ).toContain( '<dc:creator></dc:creator>' );
		expect( sanitized ).toContain( 'src="https://site.invalid/wp-content/uploads/a.webp"' );
	} );
} );
