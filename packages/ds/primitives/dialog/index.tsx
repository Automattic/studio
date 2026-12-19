import { Dialog as BaseDialog } from '@base-ui/react/dialog';
import { __ } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { createContext, useContext, useEffect, useRef } from 'react';
import { WorkspaceNavigationIcon, XIcon } from '../../icons';
import { IconButton } from '../button';
import surfaceStyles from '../surface/style.module.css';
import { registerOpenDialog, replaceOpenDialogs } from './replacement';
import styles from './style.module.css';
import type { ComponentProps, ReactNode, Ref } from 'react';

type Layout = 'default' | 'compact' | 'settings' | 'creation' | 'illustrated';

const DialogRole = createContext< 'dialog' | 'alertdialog' >( 'dialog' );

// Registers while open, so another dialog can take a `replaceable` one's place
// (`replaceOpenDialogs`) and a dialog that keeps its place blocks it.
function useOpenDialog( open: boolean | undefined, replaceable: boolean ) {
	const actionsRef = useRef< BaseDialog.Root.Actions >( null );
	useEffect( () => {
		if ( ! open ) {
			return;
		}
		return registerOpenDialog( { replaceable, close: () => actionsRef.current?.close() } );
	}, [ open, replaceable ] );
	return actionsRef;
}

export function Dialog( {
	replaceable = false,
	...props
}: BaseDialog.Root.Props & {
	/** Another top-level dialog, such as the command palette, may close it to take its place. */
	replaceable?: boolean;
} ) {
	const actionsRef = useOpenDialog( props.open, replaceable );
	return (
		<DialogRole.Provider value="dialog">
			<BaseDialog.Root actionsRef={ actionsRef } { ...props } />
		</DialogRole.Provider>
	);
}

export function AlertDialog( props: BaseDialog.Root.Props ) {
	const actionsRef = useOpenDialog( props.open, false );
	return (
		<DialogRole.Provider value="alertdialog">
			<BaseDialog.Root actionsRef={ actionsRef } { ...props } />
		</DialogRole.Provider>
	);
}

export { replaceOpenDialogs };
export { useHasOpenDialog } from './replacement';
export const DialogClose = BaseDialog.Close;

export function DialogBackButton( {
	label = __( 'Back' ),
	className,
	...props
}: Omit< ComponentProps< typeof IconButton >, 'icon' | 'variant' | 'label' > & {
	label?: string;
} ) {
	return (
		<IconButton
			variant="muted-ghost"
			icon={ <WorkspaceNavigationIcon glyph="back" /> }
			label={ label }
			tooltipSide="bottom"
			className={ clsx( styles.panelBack, className ) }
			{ ...props }
		/>
	);
}

export function DialogDismissButton( {
	label = __( 'Close' ),
	...props
}: Partial< Omit< ComponentProps< typeof IconButton >, 'variant' > > ) {
	return (
		<IconButton
			variant="muted-ghost"
			icon={ <XIcon /> }
			label={ label }
			tooltip={ false }
			{ ...props }
		/>
	);
}

export function DialogContent( {
	className,
	children,
	showCloseButton: _showCloseButton,
	layout = 'default',
	backdrop = 'dimmed',
	backdropMotion = 'none',
	keepMounted = false,
	motion = 'default',
	...props
}: ComponentProps< typeof BaseDialog.Popup > & {
	/** @deprecated Custom headers such as the onboarding guide supply their own close button. */
	showCloseButton?: false;
	layout?: Layout;
	backdrop?: 'dimmed' | 'transparent' | 'solid';
	backdropMotion?: 'none' | 'fade';
	/** Keeps ongoing operations and form state alive after dismissal. */
	keepMounted?: boolean;
	motion?: 'default' | 'none';
} ) {
	const role = useContext( DialogRole );
	return (
		<BaseDialog.Portal keepMounted={ keepMounted } className={ styles.portal }>
			<BaseDialog.Backdrop
				forceRender={ backdrop !== 'transparent' }
				data-variant={ backdrop }
				data-motion={ motion === 'none' ? 'none' : backdropMotion }
				className={ styles.overlay }
			/>
			<BaseDialog.Popup
				role={ role }
				data-slot="dialog-content"
				data-layout={ layout }
				data-backdrop={ backdrop }
				data-motion={ motion }
				className={ clsx( surfaceStyles.floating, styles.content, className ) }
				{ ...props }
			>
				{ children }
			</BaseDialog.Popup>
		</BaseDialog.Portal>
	);
}

export function DialogHeader( {
	className,
	children,
	illustration,
	...props
}: ComponentProps< 'div' > & { illustration?: ReactNode } ) {
	return (
		<div data-slot="dialog-header" className={ clsx( styles.header, className ) } { ...props }>
			{ illustration && <div className={ styles.illustration }>{ illustration }</div> }
			{ children }
			<BaseDialog.Close className={ styles.headerClose } render={ <DialogDismissButton /> } />
		</div>
	);
}

export function DialogFooter( { className, ...props }: ComponentProps< 'div' > ) {
	return (
		<div data-slot="dialog-footer" className={ clsx( styles.footer, className ) } { ...props } />
	);
}

export function DialogTitle( { className, ...props }: ComponentProps< typeof BaseDialog.Title > ) {
	return (
		<BaseDialog.Title
			data-slot="dialog-title"
			className={ clsx( styles.title, className ) }
			{ ...props }
		/>
	);
}

export function DialogDescription( {
	className,
	...props
}: ComponentProps< typeof BaseDialog.Description > ) {
	return (
		<BaseDialog.Description
			data-slot="dialog-description"
			className={ clsx( styles.description, className ) }
			{ ...props }
		/>
	);
}

/** A panel's top row: a title with optional leading content and actions, then a close button. */
export function PanelHeader( {
	title,
	titleAlign = 'start',
	leading,
	actions,
	actionsPlacement = 'below',
	onClose,
	closeLabel,
	className,
	...props
}: Omit< ComponentProps< 'div' >, 'title' > & {
	title: ReactNode;
	titleAlign?: 'start' | 'center';
	leading?: ReactNode;
	actions?: ReactNode;
	actionsPlacement?: 'below' | 'inline';
	onClose?: () => void;
	closeLabel?: string;
} ) {
	const headerActions = actions && <div className={ styles.panelActions }>{ actions }</div>;
	const inlineActions = titleAlign === 'start' || actionsPlacement === 'inline';
	return (
		<div
			data-slot="panel-header"
			data-title-align={ titleAlign }
			data-actions-placement={ actionsPlacement }
			className={ clsx( styles.panelHeader, className ) }
			{ ...props }
		>
			<div className={ styles.panelTitle }>
				{ leading }
				<h1>{ title }</h1>
			</div>
			{ inlineActions && headerActions }
			<DialogDismissButton
				className={ styles.panelClose }
				onClick={ onClose }
				label={ closeLabel }
			/>
			{ ! inlineActions && headerActions }
		</div>
	);
}

export function DialogPanel( {
	className,
	header,
	footer,
	scrollRef,
	children,
	...props
}: ComponentProps< 'div' > & {
	header: ReactNode;
	footer?: ReactNode;
	scrollRef?: Ref< HTMLDivElement >;
} ) {
	return (
		<div data-slot="dialog-panel" className={ clsx( styles.panel, className ) } { ...props }>
			{ header }
			<div data-slot="dialog-scroll-area" ref={ scrollRef } className={ styles.panelScroll }>
				<div className={ styles.panelBody }>{ children }</div>
			</div>
			{ footer }
		</div>
	);
}
