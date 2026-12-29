import { CollapsiblePanel, SidebarGroup, SidebarGroupHeader, SidebarGroupLabel } from '@studio/ds';
import {
	useEffect,
	useImperativeHandle,
	type Ref,
	useLayoutEffect,
	useRef,
	type ReactNode,
} from 'react';
import { useStoredFlag } from '@/lib/stored-map';
import { AttentionMark, type Attention } from './attention-mark';
import styles from './style.module.css';

// Opens a collapsed group when something is added to it, e.g. a new site.
// `keys` is undefined until the group's items have loaded.
function useOpenOnAddedItems( keys: string[] | undefined, open: boolean, onOpen: () => void ) {
	const previous = useRef< Set< string > | null >( null );
	useEffect( () => {
		if ( ! keys ) {
			return;
		}
		const known = previous.current;
		previous.current = new Set( keys );
		if ( known && ! open && keys.some( ( key ) => ! known.has( key ) ) ) {
			onOpen();
		}
	}, [ keys, open, onOpen ] );
}

export function SiteListGroup( {
	id,
	title,
	action,
	itemKeys,
	foldable = true,
	reorderable,
	hidden = false,
	onFold,
	openRef,
	attention,
	children,
}: {
	id: string;
	title: string;
	action?: ReactNode;
	itemKeys?: string[];
	foldable?: boolean;
	reorderable?: boolean;
	// An empty group stays mounted, hidden, so its first item still opens it.
	hidden?: boolean;
	openRef?: Ref< () => void >;
	// Shows on the title while the group is folded.
	attention?: Attention;
	onFold?: () => void;
	children: ReactNode;
} ) {
	const [ storedExpanded, setExpanded ] = useStoredFlag( `studio-ui-sidebar-group-${ id }`, true );
	useImperativeHandle( openRef, () => () => setExpanded( true ), [ setExpanded ] );
	const headerRef = useRef< HTMLDivElement >( null );
	const panelRef = useRef< HTMLDivElement >( null );
	useEffect( () => {
		const header = headerRef.current;
		if ( ! header || typeof IntersectionObserver === 'undefined' ) return;
		let scrollport = header.parentElement;
		while ( scrollport && ! /auto|scroll/.test( getComputedStyle( scrollport ).overflowY ) ) {
			scrollport = scrollport.parentElement;
		}
		const observer = new IntersectionObserver(
			( [ entry ] ) => {
				header.toggleAttribute( 'data-clipped', entry.intersectionRatio < 1 );
			},
			{ root: scrollport, threshold: 1 }
		);
		observer.observe( header );
		return () => observer.disconnect();
	}, [ hidden ] );
	const expanded = storedExpanded || ! foldable;
	useLayoutEffect( () => {
		const header = headerRef.current;
		const panel = panelRef.current;
		if ( ! header || ! panel ) return;
		let scrollport = header.parentElement;
		while ( scrollport && ! /auto|scroll/.test( getComputedStyle( scrollport ).overflowY ) ) {
			scrollport = scrollport.parentElement;
		}
		if ( ! scrollport ) return;
		const measure = () => {
			const overlap = Math.max(
				0,
				header.getBoundingClientRect().bottom - panel.getBoundingClientRect().top
			);
			const size =
				parseFloat( getComputedStyle( panel ).getPropertyValue( '--surface-fade-size' ) ) || 14;
			panel.style.setProperty( '--group-clip-top', `${ overlap }px` );
			panel.style.setProperty( '--group-fade-size', `${ Math.min( overlap, size ) }px` );
		};
		let frame = 0;
		const schedule = () => {
			cancelAnimationFrame( frame );
			frame = requestAnimationFrame( measure );
		};
		const resize = new ResizeObserver( schedule );
		resize.observe( scrollport );
		resize.observe( header );
		resize.observe( panel );
		scrollport.addEventListener( 'scroll', schedule, { passive: true } );
		measure();
		return () => {
			cancelAnimationFrame( frame );
			resize.disconnect();
			scrollport.removeEventListener( 'scroll', schedule );
		};
	}, [ expanded, hidden ] );
	useOpenOnAddedItems( itemKeys, expanded, () => setExpanded( true ) );
	if ( hidden ) {
		return null;
	}
	return (
		<SidebarGroup
			className={ styles.group }
			role="group"
			aria-label={ title }
			open={ foldable && expanded }
		>
			<SidebarGroupHeader ref={ headerRef } className={ styles.groupHeader }>
				<SidebarGroupLabel
					reorderable={ reorderable }
					expanded={ foldable ? expanded : undefined }
					onExpandedChange={ ( next ) => {
						setExpanded( next );
						if ( ! next ) {
							onFold?.();
						}
					} }
				>
					{ title }
				</SidebarGroupLabel>
				{ ! expanded && attention && <AttentionMark { ...attention } /> }
				{ action }
			</SidebarGroupHeader>
			<CollapsiblePanel ref={ panelRef } open={ expanded } className={ styles.groupPanel }>
				{ children }
			</CollapsiblePanel>
		</SidebarGroup>
	);
}
