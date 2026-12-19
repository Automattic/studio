import { ProviderLogo as DefaultProviderLogo } from '@/features/account';
import wordpressComIcon from './wordpress-com.png';
import { clsx } from 'clsx';
import styles from './style.module.css';
import type { ProviderId } from '@studio/providers';

export function ModelProviderIcon( {
	provider,
	method,
	className,
}: {
	provider: ProviderId;
	method?: string;
	className?: string;
} ) {
	return (
		<span className={ clsx( styles.icon, className ) } aria-hidden="true">
			{ provider === 'wpcom' ? (
				<img alt="" src={ wordpressComIcon } className={ styles.tile } />
			) : (
				<DefaultProviderLogo provider={ provider } method={ method } />
			) }
		</span>
	);
}
