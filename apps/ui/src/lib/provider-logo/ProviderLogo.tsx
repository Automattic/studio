import { LogoTile } from '@studio/ds';
import { SparklesIcon } from '@studio/ds/icons';
import { getProvider, type ProviderId } from '@studio/providers';
import { clsx } from 'clsx';
import { memo } from 'react';
import grokLogo from '@/lib/icons/grok.svg?raw';
import styles from './style.module.css';

// Keep the SVG DOM stable when a toast re-renders to measure its content.
export const ProviderLogo = memo( function ProviderLogo( {
	provider,
	method,
	className,
}: {
	provider: ProviderId;
	method?: string;
	className?: string;
} ) {
	const descriptor = getProvider( provider );
	const logo = provider === 'xai' && method === 'grok' ? grokLogo : descriptor.logo;
	const { icon } = descriptor;
	return (
		<LogoTile
			svg={ logo }
			className={ clsx( className, provider === 'xai' && styles.withoutOutline ) }
		>
			{ icon ? <span dangerouslySetInnerHTML={ { __html: icon } } /> : <SparklesIcon /> }
		</LogoTile>
	);
} );
