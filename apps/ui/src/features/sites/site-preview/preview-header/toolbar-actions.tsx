import {
	DEFAULT_PREVIEW_TOOLBAR,
	PREVIEW_TOOLBAR_ACTIONS,
} from '@studio/common/lib/user-settings/preferences';
import { IconButton, Menu, VisuallyHidden } from '@studio/ds';
import {
	AnnotateIcon,
	BrowserWindowIcon,
	CameraIcon,
	CodeIcon,
	SmartphoneIcon,
} from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { toast } from '@/data/app-messages';
import { useSaveUserPreferences, useUserPreferences } from '@/data/queries/use-user-preferences';
import themeStyles from '../preview-theme.module.css';
import { AnnotateButton } from './annotate-button';
import { BrowserMenu } from './browser-menu';
import styles from './style.module.css';
import { useToolbarDrag } from './use-toolbar-drag';
import type { BrowserMenuItemsProps, BrowserMenuShortcuts } from './browser-menu';
import type { PreviewToolbarAction } from '@studio/common/lib/user-settings/preferences';

type ToolbarRow = { id: PreviewToolbarAction; pinned: boolean };

export function ToolbarActions( {
	canPreview,
	compact,
	annotation,
	adminBar,
	responsive,
	screenshot,
	actions,
	disabled,
	themeStyle,
}: BrowserMenuItemsProps & { canPreview: boolean; compact: boolean } ) {
	const preferences = useUserPreferences().data;
	const { mutate, isPending, variables } = useSaveUserPreferences();
	const saved = preferences?.previewToolbar ?? DEFAULT_PREVIEW_TOOLBAR;
	const [ draft, setDraft ] = useState< ToolbarRow[] | null >( null );
	const browserOptions = useRef< HTMLButtonElement >( null );
	const [ announcement, setAnnouncement ] = useState( '' );
	const draftOrder = draft?.filter( ( row ) => row.pinned ).map( ( row ) => row.id );
	const committedOrder = ( isPending ? variables?.previewToolbar : undefined ) ?? saved;
	const order = draftOrder ?? committedOrder;
	const annotationActive = annotation?.active === true;
	const annotationPinned = order.includes( 'annotate' );
	const adminBarVisible = adminBar?.value === 'show';
	const adminBarIcon = <BrowserWindowIcon topBarFilled={ adminBarVisible } />;

	const controls = {
		annotate: annotation && {
			label: __( 'Annotate' ),
			icon: <AnnotateIcon />,
			button: <AnnotateButton { ...annotation } />,
		},
		'admin-bar': adminBar && {
			label: __( 'Admin bar' ),
			icon: adminBarIcon,
			button: (
				<IconButton
					highlightOnToggle={ false }
					icon={ adminBarIcon }
					label={ __( 'Admin bar' ) }
					tooltipLabel={ adminBarVisible ? __( 'Hide admin bar' ) : __( 'Show admin bar' ) }
					aria-pressed={ adminBarVisible }
					disabled={ disabled || adminBar.disabled }
					tooltipSide="bottom"
					onClick={ () => adminBar.onChange( adminBarVisible ? 'hide' : 'show' ) }
				/>
			),
		},
		'device-toolbar': responsive && {
			label: __( 'Device toolbar' ),
			icon: <SmartphoneIcon />,
			button: (
				<IconButton
					className={ styles.toggle }
					variant="accent-ghost"
					icon={ <SmartphoneIcon /> }
					label={ __( 'Device toolbar' ) }
					tooltipLabel={
						responsive.active ? __( 'Hide device toolbar' ) : __( 'Show device toolbar' )
					}
					aria-pressed={ responsive.active }
					disabled={ disabled || responsive.disabled }
					tooltipSide="bottom"
					onClick={ responsive.onClick }
				/>
			),
		},
		screenshot: screenshot && {
			label: __( 'Screenshot' ),
			icon: <CameraIcon />,
			button: (
				<IconButton
					icon={ <CameraIcon /> }
					label={ screenshot.capturing ? __( 'Taking screenshot…' ) : __( 'Take screenshot' ) }
					aria-description={ screenshot.disabledReason }
					aria-busy={ screenshot.capturing || undefined }
					disabled={ disabled || screenshot.disabled || screenshot.capturing }
					tooltipSide="bottom"
					onClick={ screenshot.onClick }
				/>
			),
		},
		'developer-tools': actions && {
			label: __( 'Developer tools' ),
			icon: <CodeIcon />,
			button: (
				<IconButton
					icon={ <CodeIcon /> }
					label={ __( 'Developer tools' ) }
					disabled={ disabled }
					tooltipSide="bottom"
					onClick={ actions.onOpenDevTools }
				/>
			),
		},
	};

	const shown = order.filter( ( id ) => controls[ id ] );

	const rows = draft ?? [
		...committedOrder.map( ( id ) => ( { id, pinned: true } ) ),
		...PREVIEW_TOOLBAR_ACTIONS.filter( ( id ) => ! committedOrder.includes( id ) ).map(
			( id ) => ( {
				id,
				pinned: false,
			} )
		),
	];
	function isVisible( id: PreviewToolbarAction ) {
		return ( id === 'annotate' && annotationActive ) || ( ! compact && shown.includes( id ) );
	}
	const canCustomize =
		canPreview &&
		Boolean( preferences?.previewToolbar ) &&
		PREVIEW_TOOLBAR_ACTIONS.some( ( id ) => controls[ id ] );
	const showMenu =
		canPreview && Boolean( actions || adminBar || responsive || screenshot || annotation );
	const canDragToolbar =
		! compact && Boolean( preferences?.previewToolbar ) && ! isPending && shown.length > 1;

	function save( next: PreviewToolbarAction[] ) {
		mutate(
			{ previewToolbar: next },
			{
				onError: () => toast.error( __( 'Could not save the browser toolbar. Please try again.' ) ),
			}
		);
	}

	function move(
		id: PreviewToolbarAction,
		target: PreviewToolbarAction,
		source: 'toolbar' | 'menu'
	) {
		if ( id === target ) return;
		const next = shown.filter( ( item ) => item !== id );
		next.splice( shown.indexOf( target ), 0, id );

		let index = 0;
		if ( source === 'menu' ) {
			setDraft(
				rows.map( ( row ) =>
					row.pinned && controls[ row.id ] ? { ...row, id: next[ index++ ] } : row
				)
			);
		} else {
			save( order.map( ( item ) => ( controls[ item ] ? next[ index++ ] : item ) ) );
		}
	}

	const { drag, pointerDown, containerProps } = useToolbarDrag( ( id, target ) =>
		move( id, target, 'toolbar' )
	);

	function close() {
		if (
			draftOrder &&
			( draftOrder.length !== saved.length ||
				draftOrder.some( ( id, index ) => id !== saved[ index ] ) )
		) {
			save( draftOrder );
		}
		setAnnouncement( '' );
		setDraft( null );
	}

	// Keep Annotate mounted when it moves into the menu so its shortcut still works.
	const toolbarItems =
		annotation && ! order.includes( 'annotate' ) ? [ ...shown, 'annotate' as const ] : shown;
	const sourceIndex = drag ? shown.indexOf( drag.id ) : -1;
	const destinationIndex = drag ? shown.indexOf( drag.target ) : -1;

	function setPinned( id: PreviewToolbarAction, pinned: boolean ) {
		setDraft( ( current ) =>
			( current ?? rows ).map( ( row ) => ( row.id === id ? { ...row, pinned } : row ) )
		);
	}

	const menuShortcuts: BrowserMenuShortcuts = Object.fromEntries(
		PREVIEW_TOOLBAR_ACTIONS.flatMap( ( id ) => {
			const control = controls[ id ];
			return control
				? [
						[
							id,
							{
								label: control.label,
								pinned: order.includes( id ),
								onPinnedChange: canCustomize
									? ( pinned: boolean ) => setPinned( id, pinned )
									: undefined,
							},
						],
				  ]
				: [];
		} )
	);

	const customizeToolbar = (
		<>
			{ rows
				.filter( ( { id } ) => controls[ id ] )
				.map( ( { id, pinned } ) => {
					const { icon, label } = controls[ id ]!;
					const index = shown.indexOf( id );
					const canReorder = pinned && shown.length > 1;
					return (
						<Menu.CheckboxItem
							key={ id }
							checked={ pinned }
							closeOnClick={ false }
							aria-description={
								canReorder
									? __( 'Use Alt and the up or down arrow key to move this shortcut.' )
									: undefined
							}
							aria-keyshortcuts={ canReorder ? 'Alt+ArrowUp Alt+ArrowDown' : undefined }
							onCheckedChange={ ( checked ) => setPinned( id, checked ) }
							onKeyDown={ ( event ) => {
								if (
									! canReorder ||
									! event.altKey ||
									( event.key !== 'ArrowUp' && event.key !== 'ArrowDown' )
								)
									return;
								event.preventDefault();
								event.stopPropagation();
								const position = index + ( event.key === 'ArrowUp' ? -1 : 1 );
								const target = shown[ position ];
								if ( ! target ) return;
								const item = event.currentTarget;
								flushSync( () => move( id, target, 'menu' ) );
								item.focus();
								setAnnouncement(
									sprintf(
										__( '%1$s moved to position %2$d of %3$d.' ),
										label,
										position + 1,
										shown.length
									)
								);
							} }
						>
							{ icon }
							{ label }
						</Menu.CheckboxItem>
					);
				} ) }
			<VisuallyHidden role="status">{ announcement }</VisuallyHidden>
		</>
	);

	const actionsBar = (
		<div className={ styles.headerSide }>
			<div
				className={ styles.previewActions }
				data-preview-toolbar-shortcuts
				data-reordering={ !! drag || undefined }
				hidden={ ! annotationActive && ( compact || ! shown.length ) }
				{ ...containerProps }
			>
				{ toolbarItems.map( ( id, index ) => {
					let shift: 'start' | 'end' | undefined;
					if ( destinationIndex >= 0 && index >= destinationIndex && index < sourceIndex ) {
						shift = 'end';
					} else if ( index > sourceIndex && index <= destinationIndex ) {
						shift = 'start';
					}

					const keepVisible = annotationActive && id === 'annotate';
					const reorderable = canDragToolbar && shown.includes( id );

					return (
						<div
							key={ id }
							hidden={ ! isVisible( id ) }
							data-retain-on-compact={ keepVisible || undefined }
							className={ styles.shortcut }
							data-toolbar-shortcut={ id }
							data-reorderable={ reorderable || undefined }
							data-drag-source={ drag?.id === id || undefined }
							onPointerDown={ reorderable ? ( event ) => pointerDown( event, id ) : undefined }
							onClick={
								keepVisible && ( compact || ! annotationPinned )
									? ( event ) => {
											if ( event.currentTarget.contains( document.activeElement ) )
												browserOptions.current?.focus();
									  }
									: undefined
							}
						>
							<span
								className={ styles.shortcutContent }
								data-shift={ shift }
								style={ drag?.id === id ? { translate: `${ drag.offset }px` } : undefined }
							>
								{ controls[ id ]!.button }
							</span>
						</div>
					);
				} ) }
				{ drag
					? createPortal(
							<div className={ styles.dragShield } aria-hidden="true" />,
							document.body
					  )
					: null }
			</div>
			{ showMenu ? (
				<BrowserMenu
					triggerRef={ browserOptions }
					onClose={ close }
					shortcuts={ menuShortcuts }
					pinDisabled={ isPending }
					themeStyle={ themeStyle }
					actions={ actions }
					adminBar={ adminBar }
					responsive={ responsive }
					screenshot={ screenshot }
					annotation={ annotation }
					disabled={ disabled }
				/>
			) : null }
		</div>
	);

	if ( ! canCustomize ) return actionsBar;

	return (
		<Menu.ContextMenuRoot
			disabled={ isPending }
			onOpenChange={ ( open ) => {
				if ( open ) adminBar?.onRead();
				else close();
			} }
		>
			<Menu.ContextMenuTrigger render={ actionsBar } />
			<Menu.ContextPopup
				aria-label={ __( 'Customize toolbar' ) }
				className={ themeStyle ? themeStyles.popup : undefined }
				style={ themeStyle }
				data-color-scheme={ themeStyle?.[ '--preview-theme-color-scheme' ] }
			>
				{ customizeToolbar }
			</Menu.ContextPopup>
		</Menu.ContextMenuRoot>
	);
}
