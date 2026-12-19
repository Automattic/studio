import { clsx } from 'clsx';
import { Icon } from './icon';
import styles from './icon.module.css';
import type { ComponentProps } from 'react';

export function LoginIcon( {
	reverse = false,
	className,
	...props
}: ComponentProps< 'svg' > & { reverse?: boolean } ) {
	return (
		<Icon className={ clsx( styles.directional, className ) } { ...props }>
			<path
				transform={ `translate(0.75, 0.75) scale(0.9375) rotate(${ reverse ? 90 : -90 } 12 12)` }
				d="M12 17V3M18 11L12 17L6 11M19 21H5"
			/>
		</Icon>
	);
}

export function LogoutIcon( props: ComponentProps< 'svg' > ) {
	return <LoginIcon { ...props } reverse />;
}
