import { Button, Marker, MarkerContent } from '@studio/ds';
import { BranchIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import styles from './style.module.css';

export function BranchMarker( {
	title,
	href,
	onOpen,
}: {
	title?: string;
	href: string;
	onOpen?: () => void;
} ) {
	return (
		<Marker className={ styles.marker } data-branch-origin>
			<MarkerContent>
				<BranchIcon className={ styles.icon } />
				<span className={ styles.label }>{ __( 'Branched from' ) }</span>
				<Button
					variant="inline-link"
					size="inline"
					className={ styles.link }
					render={ <a href={ href } /> }
					nativeButton={ false }
					role="link"
					onClick={ ( event ) => {
						if (
							onOpen &&
							! ( event.metaKey || event.ctrlKey || event.shiftKey || event.altKey )
						) {
							event.preventDefault();
							onOpen();
						}
					} }
					title={ title }
				>
					<span className={ styles.title }>{ title || __( 'Original chat' ) }</span>
				</Button>
			</MarkerContent>
		</Marker>
	);
}
