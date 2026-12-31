import { PreviewFrame, PreviewImage } from '@studio/ds';
import styles from './style.module.css';
import type { ReactNode } from 'react';

export function SiteIdentity( {
	title,
	description,
	thumbnailUrl,
	thumbnailAlt = '',
	fallback,
}: {
	title: ReactNode;
	description?: ReactNode;
	thumbnailUrl?: string | null;
	thumbnailAlt?: string;
	fallback?: ReactNode;
} ) {
	return (
		<span className={ styles.identity }>
			<PreviewFrame className={ styles.thumbnail }>
				{ fallback && (
					<span className={ styles.fallback } aria-hidden="true">
						{ fallback }
					</span>
				) }
				<PreviewImage
					key={ thumbnailUrl }
					src={ thumbnailUrl ?? undefined }
					alt={ thumbnailAlt }
					loading="lazy"
					decoding="async"
				/>
			</PreviewFrame>
			<span className={ styles.text }>
				<span className={ styles.title }>{ title }</span>
				{ description && <span className={ styles.description }>{ description }</span> }
			</span>
		</span>
	);
}
