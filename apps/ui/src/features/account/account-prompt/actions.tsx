import { Button, FieldError } from '@studio/ds';
import { clsx } from 'clsx';
import { useWordPressAccountAction } from '@/data/queries/use-auth-user';
import styles from './style.module.css';
import type { AuthAnalytics } from '@studio/common/lib/auth-tracks';
import type { TracksAuthSource } from '@studio/common/lib/record-tracks-event';

export function BrowserAccountAction( {
	source,
	analytics,
	scope,
	disabled,
	compact,
	trackExposure,
	onAuthenticateStart,
}: {
	source: TracksAuthSource;
	analytics?: AuthAnalytics;
	scope?: string;
	disabled?: boolean;
	compact?: boolean;
	trackExposure?: boolean;
	onAuthenticateStart?: () => void;
} ) {
	const { promptRef, ...account } = useWordPressAccountAction( {
		source,
		analytics,
		scope,
		trackExposure,
	} );
	return (
		<div className={ clsx( styles.accountActions, compact && styles.compactActions ) }>
			{ account.error && <FieldError>{ account.error.message }</FieldError> }
			<Button
				variant={ compact ? 'outline' : 'accent' }
				size={ compact ? undefined : 'xl' }
				ref={ promptRef }
				disabled={ disabled || !! account.offlineMessage || account.status === 'pending' }
				onClick={ () => {
					onAuthenticateStart?.();
					account.mutate();
				} }
			>
				{ account.label }
			</Button>
		</div>
	);
}
