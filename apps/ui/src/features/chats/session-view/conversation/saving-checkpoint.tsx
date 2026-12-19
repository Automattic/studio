import { Button } from '@studio/ds';
import { __ } from '@wordpress/i18n';
import { useEffect, useState } from 'react';
import { useOpenSettings } from '@/data/use-open-settings';
import styles from './style.module.css';

// The turn waits for its checkpoint; a save still going after this long says why.
const SLOW_SAVE_MS = 10_000;

export function SavingCheckpoint( { siteId, first }: { siteId: string; first: boolean } ) {
	const openSettings = useOpenSettings();
	const [ slow, setSlow ] = useState( false );
	useEffect( () => {
		const timer = setTimeout( () => setSlow( true ), SLOW_SAVE_MS );
		return () => clearTimeout( timer );
	}, [] );
	return (
		<div
			className={ slow ? styles.checkpointStatus : styles.checkpointStatusPending }
			role="status"
		>
			{ slow ? (
				<>
					<span>
						{ first
							? __(
									'Saving the first checkpoint of this site. The first one takes a while; later ones only save what changed.'
							  )
							: __(
									'Saving a checkpoint of this site is taking a while. You can turn automatic checkpoints off for this site.'
							  ) }
					</span>
					<Button
						variant="inline-accent"
						size="inline"
						onClick={ () => openSettings( 'site-checkpoints', siteId, 'site-checkpoints-enabled' ) }
					>
						{ __( 'Open checkpoint settings' ) }
					</Button>
				</>
			) : null }
		</div>
	);
}
