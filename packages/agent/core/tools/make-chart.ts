import { __ } from '@wordpress/i18n';
import { Type, type Static } from 'typebox';
import { platform } from '@studio/agent/core/platform';
import { defineTool, LOCAL_CHANGE } from './define-tool';
import { textResult } from './utils';

const chartInput = Type.Object( {
	labels: Type.Array( Type.String(), { description: 'Category labels in plotting order.' } ),
	series: Type.Array(
		Type.Object( {
			label: Type.Optional( Type.String() ),
			values: Type.Array(
				Type.Union( [
					Type.Number(),
					Type.Null(),
					Type.Object( { value: Type.Number(), estimated: Type.Literal( true ) } ),
				] ),
				{ description: 'One value per label. Use null for a gap.' }
			),
		} ),
		{ description: 'Up to five series.' }
	),
	type: Type.Optional( Type.Enum( [ 'bar', 'line' ] ) ),
	stacked: Type.Optional( Type.Boolean( { description: 'Stack bars instead of grouping them.' } ) ),
	title: Type.Optional( Type.String() ),
	subtitle: Type.Optional( Type.String() ),
	note: Type.Optional( Type.String() ),
	value_format: Type.Optional(
		Type.Enum( [ 'number', 'currency', 'percent', 'compact' ], {
			description: 'Percent takes fractions: 0.25 becomes 25%.',
		} )
	),
	currency: Type.Optional( Type.String( { description: 'Currency prefix, e.g. $ or €.' } ) ),
	table: Type.Optional(
		Type.Boolean( { description: 'Include a table with all labels and values.' } )
	),
	theme: Type.Optional( Type.Enum( [ 'dark', 'light' ] ) ),
} );

export type ChartInput = Static< typeof chartInput >;
export type RenderChart = ( input: ChartInput ) => Promise< Uint8Array >;

export function createMakeChartTool( render: RenderChart ) {
	return defineTool(
		'make_chart',
		'Make a bar or line chart from numbers you actually have. Use a line chart for more than 100 labels or 200 bars (up to 400 labels).',
		chartInput.properties,
		async ( input, { host, onProgress } ) => {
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
							alt: input.title?.trim() || __( 'Chart' ),
							mediaId: null,
							source: { type: 'local', path, name, mimeType: 'image/png' },
						},
					},
				],
			};
		},
		{ annotations: LOCAL_CHANGE, title: () => __( 'Make a chart' ) }
	);
}
