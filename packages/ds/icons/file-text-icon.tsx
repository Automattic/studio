import { FileIcon } from './file-icon';
import type { ComponentProps } from 'react';

export function FileTextIcon( props: ComponentProps< 'svg' > ) {
	return (
		<FileIcon viewBox="0 0 24 24" { ...props }>
			<path vectorEffect="non-scaling-stroke" d="M7 15.5h8" />
		</FileIcon>
	);
}
