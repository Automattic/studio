import { Menu, VisuallyHidden } from '@studio/ds';
import { CheckIcon, DuplicateIcon, TriangleAlertIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { useCopyText } from '@/data/host/use-copy-text';

export function CopyLinkMenuItem( {
	url,
	label = __( 'Copy link' ),
}: {
	url: string;
	label?: string;
} ) {
	const { copied, failed, copy } = useCopyText( url, { inlineError: true } );
	const Icon = failed ? TriangleAlertIcon : copied ? CheckIcon : DuplicateIcon;
	return (
		<Menu.Item closeOnClick={ false } onClick={ copy } aria-label={ label }>
			<Icon aria-hidden="true" />
			<span>{ label }</span>
			{ failed && <span aria-hidden="true">{ __( 'Could not copy' ) }</span> }
			<VisuallyHidden role="status">
				{ failed ? __( 'Could not copy' ) : copied ? __( 'Copied' ) : '' }
			</VisuallyHidden>
		</Menu.Item>
	);
}
