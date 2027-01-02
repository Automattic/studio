import { Badge } from '@studio/ds';
import { TriangleAlertIcon } from '@studio/ds/icons';
import styles from './style.module.css';

export function NeedsInputBadge( { label }: { label: string } ) {
	return (
		<Badge
			className={ styles.needsInputBadge }
			size="icon"
			variant="accent"
			role="status"
			aria-label={ label }
		>
			<TriangleAlertIcon />
		</Badge>
	);
}
