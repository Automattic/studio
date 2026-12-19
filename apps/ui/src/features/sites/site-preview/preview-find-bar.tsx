import { IconButton, Input } from '@studio/ds';
import { ArrowDownIcon, ArrowUpIcon, XIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { useEffect, useRef, type KeyboardEvent } from 'react';
import { isImeComposing } from '@/lib/keyboard';
import styles from './preview-find-bar.module.css';

export function PreviewFindBar( {
	query,
	pending,
	matches,
	activeMatch,
	focusNonce,
	onQueryChange,
	onNext,
	onPrevious,
	onClose,
}: {
	query: string;
	pending?: boolean;
	matches: number;
	activeMatch: number;
	focusNonce: number;
	onQueryChange: ( query: string ) => void;
	onNext: () => void;
	onPrevious: () => void;
	onClose: () => void;
} ) {
	const inputRef = useRef< HTMLElement | null >( null );
	useEffect( () => {
		const input = inputRef.current;
		if ( ! ( input instanceof HTMLInputElement ) ) return;
		input.focus();
		input.select();
	}, [ focusNonce ] );

	const status =
		! query || pending
			? ''
			: matches
			? sprintf( __( '%1$d of %2$d' ), activeMatch, matches )
			: __( 'No results' );

	const handleKeyDown = ( event: KeyboardEvent< HTMLElement > ) => {
		if ( isImeComposing( event ) ) return;
		if ( event.key === 'Escape' ) {
			event.preventDefault();
			event.stopPropagation();
			onClose();
			return;
		}
		if ( event.key === 'Enter' && event.target === inputRef.current ) {
			event.preventDefault();
			if ( event.shiftKey ) onPrevious();
			else onNext();
		}
	};

	return (
		<div
			className={ styles.bar }
			role="search"
			data-preview-find
			aria-label={ __( 'Find in page' ) }
			data-control-size="compact"
			onKeyDownCapture={ handleKeyDown }
		>
			<Input
				className={ styles.field }
				ref={ inputRef }
				value={ query }
				placeholder={ __( 'Find in page' ) }
				aria-label={ __( 'Find in page' ) }
				onChange={ ( event ) => onQueryChange( event.target.value ) }
			/>

			<span className={ styles.status } aria-live="polite">
				{ status }
			</span>
			<IconButton
				icon={ <ArrowUpIcon /> }
				label={ __( 'Previous match' ) }
				tooltipSide="bottom"
				disabled={ ! matches }
				onClick={ onPrevious }
			/>
			<IconButton
				icon={ <ArrowDownIcon /> }
				label={ __( 'Next match' ) }
				tooltipSide="bottom"
				disabled={ ! matches }
				onClick={ onNext }
			/>
			<IconButton
				icon={ <XIcon /> }
				label={ __( 'Close find' ) }
				tooltipSide="bottom"
				onClick={ onClose }
			/>
		</div>
	);
}
