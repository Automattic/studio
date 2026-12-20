import { DefaultExporter, SqlExporter } from './exporters';
import { ExportOptions, Exporter, NewExporter } from './types';

const exporters: NewExporter[] = [ DefaultExporter, SqlExporter ];

export async function getExporter( exportOptions: ExportOptions ): Promise< Exporter | null > {
	for ( const Exporter of exporters ) {
		const exporterInstance = new Exporter( exportOptions );
		if ( await exporterInstance.canHandle() ) {
			return exporterInstance;
		}
	}
	return null;
}
