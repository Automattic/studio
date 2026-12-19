import { IconButton, InputGroup, InputGroupInput } from '@studio/ds';
import { ArrowDownIcon, ArrowUpIcon, XIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { useEffect, useRef, type KeyboardEvent } from 'react';
import styles from './preview-find-bar.module.css';

export function PreviewFindBar( {
	query,
	matches,
	activeMatch,
	focusNonce,
	onQueryChange,
	onNext,
	onPrevious,
	onClose,
}: {
	query: string;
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

	const status = ! query
		? ''
		: matches
		? sprintf( __( '%1$d of %2$d' ), activeMatch, matches )
		: __( 'No results' );

	const handleKeyDown = ( event: KeyboardEvent< HTMLElement > ) => {
		if ( event.key === 'Escape' ) {
			event.preventDefault();
			event.stopPropagation();
			onClose();
			return;
		}
		if ( event.key === 'Enter' ) {
			event.preventDefault();
			if ( event.shiftKey ) onPrevious();
			else onNext();
		}
	};

	return (
		<div
			className={ styles.bar }
			role="search"
			aria-label={ __( 'Find in page' ) }
			data-control-size="compact"
		>
			<InputGroup className={ styles.field }>
				<InputGroupInput
					ref={ inputRef }
					value={ query }
					placeholder={ __( 'Find in page' ) }
					aria-label={ __( 'Find in page' ) }
					onChange={ ( event ) => onQueryChange( event.target.value ) }
					onKeyDown={ handleKeyDown }
				/>
			</InputGroup>
			<span className={ styles.status } data-empty={ ! query || undefined } aria-live="polite">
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
