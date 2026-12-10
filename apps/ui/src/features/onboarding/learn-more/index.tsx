import { getLocalizedLink } from '@studio/common/lib/docs-links';
import { Button } from '@studio/ds';
import { __ } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { useConnector } from '@/data/core';
import { useUserLocale } from '@/data/queries/use-user-locale';
import styles from './style.module.css';
import type { DocsLinkKey } from '@studio/common/lib/docs-links';
import type { MouseEvent } from 'react';

// A Studio docs page, or any other page by its URL.
type Props = (
	| { docsLinksKey: DocsLinkKey; url?: never }
	| { url: string; docsLinksKey?: never }
) & {
	className?: string;
	variant?: 'inline-link' | 'outline';
};

function MoreLink( {
	docsLinksKey,
	url,
	className,
	label,
	variant = 'inline-link',
}: Props & { label: string } ) {
	const connector = useConnector();
	const locale = useUserLocale();

	const handleClick = ( event: MouseEvent ) => {
		event.stopPropagation();
		event.preventDefault();
		void connector.openExternalUrl( url ?? getLocalizedLink( locale, docsLinksKey ) );
	};

	return (
		<Button
			type="button"
			variant={ variant }
			size={ variant === 'inline-link' ? 'inline' : undefined }
			className={ clsx( variant === 'inline-link' && styles.link, className ) }
			onClick={ handleClick }
		>
			{ label }
		</Button>
	);
}

export function LearnMoreLink( {
	label = __( 'Learn more…' ),
	...props
}: Props & { label?: string } ) {
	return <MoreLink { ...props } label={ label } />;
}

export function LearnHowLink( props: Props ) {
	return <MoreLink { ...props } label={ __( 'Learn how…' ) } />;
}
