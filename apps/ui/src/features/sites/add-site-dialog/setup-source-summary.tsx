import { __ } from '@wordpress/i18n';
import { useAddSite } from './context';
import styles from './style.module.css';

export function SetupSourceSummary() {
	const { source } = useAddSite();
	let label: string;
	let name: string;
	if ( source.type === 'blueprint' && source.blueprint && ! source.blueprint.slug ) {
		label = __( 'Blueprint:' );
		name = source.blueprint.file.name;
	} else if ( source.type === 'import' && source.backup ) {
		label = source.backup.name.toLowerCase().endsWith( '.xml' )
			? __( 'WordPress export:' )
			: __( 'Site backup:' );
		name = source.backup.name;
	} else if ( source.type === 'connect' ) {
		label = __( 'Source site:' );
		name = source.remote.url;
	} else if ( source.type === 'folder' ) {
		label = __( 'Existing WordPress site:' );
		name = source.folder.name;
	} else {
		return null;
	}
	return (
		<p className={ styles.sourceSummary }>
			{ label } <span className={ styles.sourceName }>{ name }</span>
		</p>
	);
}
