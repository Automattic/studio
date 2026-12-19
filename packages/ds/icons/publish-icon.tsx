import { ExportIcon } from './export-icon';
import type { ComponentProps } from 'react';

export function PublishIcon( props: ComponentProps< 'svg' > ) {
	return <ExportIcon { ...props } arrowDirection="up" />;
}
