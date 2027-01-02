import { __ } from '@wordpress/i18n';
import { platform } from '@studio/agent/core/platform';
import { LOCAL_CHANGE, type StudioToolDefinition } from './define-tool';
import { textResult } from './utils';

interface ChartDescription {
	description: string;
	// A JSON Schema.
	parameters: Record< string, unknown >;
}

/** What draws the charts. It says itself what it takes, so a newer one offers more on its own. */
export interface ChartMaker {
	// Not known until it's set up, which the first chart does.
	described?: ChartDescription;
	describe(): Promise< ChartDescription >;
	// Resolves with a PNG.
	render( input: Record< string, unknown > ): Promise< Uint8Array >;
}

/** Shows a chart in the chat and nowhere else. */
export function createMakeChartTool( {
	described,
	describe,
	render,
}: ChartMaker ): StudioToolDefinition {
	return {
		name: 'make_chart',
		label: 'make_chart',
		title: () => __( 'Make a chart' ),
		description: described
			? `${ described.description } Use numbers you actually have.`
			: 'Draw a bar or line chart from numbers you actually have. Call it without parameters first: it answers with the ones it takes.',
		parameters: ( described?.parameters ?? {
			type: 'object',
			properties: {},
		} ) as unknown as StudioToolDefinition[ 'parameters' ],
		annotations: LOCAL_CHANGE,
		async handler( input: Record< string, unknown >, { host, onProgress } ) {
			if ( ! described && ! Object.keys( input ).length ) {
				const { parameters } = await describe();
				return textResult(
					`Call make_chart again with parameters that fit this JSON Schema: ${ JSON.stringify(
						parameters
					) }`
				);
			}
			const bytes = await render( input );
			const name = `chart-${ crypto.randomUUID() }.png`;
			const { path, fileUrl } = await platform().saveImage( host, name, bytes );
			if ( ! host.ui ) {
				onProgress( `Saved chart to ${ path }` );
				return textResult(
					`The terminal does not show the chart. Give the user its file path: ${ path }`
				);
			}
			return {
				...textResult(
					'The user can see the chart in the chat. Summarize the takeaway instead of repeating the numbers or embedding the chart again.'
				),
				studioArtifacts: [
					{
						type: 'media',
						widgetProps: {
							url: fileUrl,
							mediaKind: 'image',
							layout: 'chart',
							alt: ( typeof input.title === 'string' && input.title.trim() ) || __( 'Chart' ),
							mediaId: null,
							source: { type: 'local', path, name, mimeType: 'image/png' },
						},
					},
				],
			};
		},
	};
}
