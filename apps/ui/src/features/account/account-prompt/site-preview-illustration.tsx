import { StudioIcon } from '@studio/ds';
import site1 from './assets/site-1.png';
import site2 from './assets/site-2.png';
import site3 from './assets/site-3.png';
import styles from './style.module.css';

export const previewSiteImage = site2;

export function SitePreviewIllustration( { showStudioIcon = true }: { showStudioIcon?: boolean } ) {
	return (
		<div aria-hidden="true" className={ styles.illustration }>
			<span className={ styles.cardStart } style={ { backgroundImage: `url(${ site1 })` } } />
			<span className={ styles.cardEnd } style={ { backgroundImage: `url(${ site3 })` } } />
			<span className={ styles.cardCenter } style={ { backgroundImage: `url(${ site2 })` } } />
			{ showStudioIcon && <StudioIcon className={ styles.studioIcon } /> }
		</div>
	);
}
