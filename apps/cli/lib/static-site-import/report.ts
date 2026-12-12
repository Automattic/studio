import fs from 'fs';
import path from 'path';
import { z } from 'zod';

const reportReference = z.object( {
	response: z.object( {
		result: z.object( {
			response_artifacts: z.object( {
				artifacts: z.object( { import_report: z.object( { path: z.string() } ) } ),
			} ),
		} ),
	} ),
} );
const checks = z.record( z.string(), z.object( { status: z.string() } ) );
const metrics = z.object( {
	preset_share: z.number().optional(),
	restyle_coverage: z.number().optional(),
	palette_size: z.number().optional(),
} );
const dimensions = z.array( z.object( { id: z.string(), status: z.string() } ) );

export function readImportReport( sitePath: string, receipt: unknown ) {
	const ref = reportReference.safeParse( receipt );
	if ( ! ref.success ) {
		return;
	}
	try {
		const root = fs.realpathSync( sitePath );
		const file = fs.realpathSync(
			path.resolve(
				sitePath,
				ref.data.response.result.response_artifacts.artifacts.import_report.path
			)
		);
		const relative = path.relative( root, file );
		if (
			relative.startsWith( '..' + path.sep ) ||
			path.isAbsolute( relative ) ||
			path.basename( file ) !== 'import-report.json'
		) {
			return;
		}
		const report = JSON.parse( fs.readFileSync( file, 'utf8' ) );
		const statuses = checks.safeParse( report.block_theme_scorecard?.checks ).data ?? {};
		const handoff = dimensions.safeParse( report.owner_handoff_evidence?.dimensions ).data ?? [];
		return {
			path: file,
			checks: Object.fromEntries(
				Object.entries( statuses ).map( ( [ name, check ] ) => [ name, check.status ] )
			),
			metrics:
				metrics.safeParse(
					report.design_system?.metrics ?? report.materialization_receipt?.design_system?.metrics
				).data ?? {},
			handoff: Object.fromEntries(
				handoff
					.filter( ( item ) => item.status !== 'pass' )
					.map( ( item ) => [ item.id, item.status ] )
			),
		};
	} catch {
		// Older importer versions and incomplete reports can lack optional diagnostics.
		return;
	}
}
