import { Menu, VisuallyHidden } from '@studio/ds';
import { CheckIcon, DuplicateIcon, TriangleAlertIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { useRef } from 'react';
import { useCopyText } from '@/data/host/use-copy-text';

export function CopyLinkMenuItem( {
	url,
	label = __( 'Copy link' ),
	onCopy,
	showCopyNotice = false,
}: {
	url: string;
	label?: string;
	showCopyNotice?: boolean;
	onCopy?: () => void;
} ) {
	const itemRef = useRef< HTMLDivElement >( null );
	const { copied, failed, feedbackSequence, copy } = useCopyText( url, {
		isInlineFeedbackVisible: () =>
			! showCopyNotice && !! itemRef.current?.closest( '[role="menu"][data-open]' ),
		fallbackSuccessMessage: __( 'Link copied' ),
	} );
	const Icon = failed ? TriangleAlertIcon : copied ? CheckIcon : DuplicateIcon;
	return (
		<Menu.Item
			ref={ itemRef }
			closeOnClick={ false }
			onClick={ () => {
				onCopy?.();
				void copy();
			} }
			aria-label={ label }
			label={ label }
		>
			<Icon aria-hidden="true" />
			<span>{ label }</span>
			{ failed && <span aria-hidden="true">{ __( 'Could not copy' ) }</span> }
			<VisuallyHidden role="status">
				{ ! showCopyNotice && feedbackSequence !== undefined && (
					<span key={ feedbackSequence }>{ failed ? __( 'Could not copy' ) : __( 'Copied' ) }</span>
				) }
			</VisuallyHidden>
		</Menu.Item>
	);
}
