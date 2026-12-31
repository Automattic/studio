import { getMotionDuration } from '@studio/ds/theme';
import { useEffect, useState, type ReactNode } from 'react';
import { PreviewParticles } from '@/features/sites';
import styles from './style.module.css';

export function EmptyChatBackground( {
	visible,
	loading = false,
	children,
}: {
	visible: boolean;
	loading?: boolean;
	children?: ReactNode;
} ) {
	// Fade out under the first prompt, then release the canvas.
	const [ mounted, setMounted ] = useState( visible );
	if ( visible && ! mounted ) setMounted( true );
	useEffect( () => {
		if ( visible || ! mounted ) return;
		const timer = window.setTimeout( () => setMounted( false ), getMotionDuration( 'layout' ) );
		return () => window.clearTimeout( timer );
	}, [ visible, mounted ] );

	return mounted ? (
		<div className={ styles.emptyState } data-hidden={ ! visible || undefined }>
			<PreviewParticles active={ loading } showLogo={ loading } />
			{ children }
		</div>
	) : null;
}
