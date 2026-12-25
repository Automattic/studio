import { pageBrowser } from '@studio/agent/core/pages';
import type { Drawn, Renderer } from '@studio/agent/core/designer';

/** Draws an HTML document at each width, and runs `measure` in it, a function's source. */
export async function renderDocument( {
	html,
	views,
	fullPage,
	measure,
}: Omit< Parameters< Renderer >[ 0 ], 'signal' > ): Promise< Drawn[] > {
	const page = await pageBrowser().open( { html } );
	try {
		const drawn: Drawn[] = [];
		for ( const [ width, screen ] of views ) {
			await page.setViewportSize( { width, height: screen } );
			const box = await page.evaluate( async () => {
				await document.fonts.ready;
				await Promise.all(
					[ ...document.images ].map( ( image ) => {
						image.loading = 'eager';
						return image.decode().catch( () => undefined );
					} )
				);
				return {
					height: Math.ceil(
						document.body.firstElementChild?.getBoundingClientRect().height ??
							document.body.scrollHeight
					),
					overflow: Math.max( 0, document.documentElement.scrollWidth - window.innerWidth ),
				};
			} );
			drawn.push( {
				width,
				screen,
				png: await page.screenshot( { fullPage, type: 'png' } ),
				...box,
				measured: measure ? await page.evaluate< string[] >( `(${ measure })()` ) : [],
			} );
		}
		return drawn;
	} finally {
		await page.close();
	}
}
