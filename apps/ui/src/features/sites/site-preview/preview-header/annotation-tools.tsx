import { IconButton } from '@studio/ds';
import { DrawIcon, SelectIcon, TrashIcon, DrawIconHandle } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { useRef, type Ref } from 'react';
import styles from './annotation-tools.module.css';

export function AnnotationTools( {
	ref,
	visible,
	drawing,
	disabled,
	pageTools,
	onToggle,
	onDiscard,
}: {
	ref?: Ref< HTMLDivElement >;
	visible: boolean;
	drawing: boolean;
	disabled: boolean;
	pageTools: boolean;
	onToggle: () => void;
	onDiscard: () => void;
} ) {
	const drawIcon = useRef< DrawIconHandle >( null );
	return (
		<div className={ styles.overlay }>
			<div
				ref={ ref }
				className={ styles.tools }
				data-tour={ visible && pageTools ? 'annotate-tools' : undefined }
				role="group"
				aria-label={ __( 'Annotation tools' ) }
				aria-hidden={ ! visible }
				data-visible={ visible || undefined }
				inert={ ! visible }
			>
				{ pageTools ? (
					<>
						<IconButton
							shape="round"
							variant="accent-ghost"
							icon={ <SelectIcon /> }
							label={ __( 'Select' ) }
							shortcut={ { displayShortcut: 'V', ariaKeyShortcut: 'v' } }
							aria-pressed={ ! drawing }
							disabled={ disabled }
							focusableWhenDisabled={ false }
							tooltip={ visible }
							onClick={ () => {
								if ( drawing ) onToggle();
							} }
						/>
						<IconButton
							shape="round"
							variant="accent-ghost"
							icon={ <DrawIcon ref={ drawIcon } /> }
							label={ __( 'Draw' ) }
							shortcut={ { displayShortcut: 'D', ariaKeyShortcut: 'd' } }
							aria-pressed={ drawing }
							disabled={ disabled }
							focusableWhenDisabled={ false }
							tooltip={ visible }
							onClick={ ( event ) => {
								onToggle();
								if ( ! drawing && event.detail > 0 ) drawIcon.current?.play();
							} }
						/>
					</>
				) : null }
				<IconButton
					shape="round"
					destructive
					icon={ <TrashIcon /> }
					label={ __( 'Discard annotations' ) }
					disabled={ disabled }
					focusableWhenDisabled={ false }
					tooltip={ visible }
					onClick={ onDiscard }
				/>
			</div>
		</div>
	);
}
