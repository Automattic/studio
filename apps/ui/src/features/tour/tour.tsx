import { useParams, useSearch } from '@tanstack/react-router';
import { __ } from '@wordpress/i18n';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { useTourProgress, useUpdateTourProgress } from '@/data/queries/use-tour-progress';
import { useSites } from '@/data/queries/use-sites';
import { useRevealSiteChat } from '@/data/use-open-site';
import { useOptionalSessionPreviewUI } from '@/data/use-session-ui';
import { useTourLifecycle, useTourTracking } from '@/data/tour-analytics';
import { FeaturePopover, replaceOpenDialogs } from '@studio/ds';
import { TOUR_REPLAY_EVENT, useReplayTour } from './use-replay-tour';
import { usePausedTourNotice } from './use-paused-tour';
import type { TourProgress } from '@/data/core';
import type { KeyboardEvent, MouseEvent as ReactMouseEvent } from 'react';

type Step = NonNullable< TourProgress[ 'step' ] >;
const ACTIVE_ANNOTATE_TARGET =
	'[data-tour~="annotate"][aria-pressed="true"], [data-tour~="annotate"] [aria-pressed="true"]';
const ANNOTATION_CONTEXT_TARGET = '[data-tour~="composer"][data-tour-annotations]';
const ANNOTATE_TARGET = '[data-tour~="annotate"]:not(:disabled, [aria-disabled="true"])';

type CreateStage = 'gallery' | 'details' | 'setup';
type GalleryStep = 'fresh' | 'design';

function getStep(
	step: Step,
	createStage: CreateStage,
	galleryStep: GalleryStep,
	sidebarClosed: boolean
) {
	switch ( step ) {
		case 'intro':
			return {
				title: sidebarClosed ? __( 'Open the sidebar' ) : __( 'Add a new site' ),
				description: sidebarClosed
					? __( 'Your sites live here. Open the sidebar to explore ways to add a new site.' )
					: __(
							'Start from scratch, try a design, or bring an existing site into WordPress Studio. You can explore without creating another site.'
					  ),
				action: sidebarClosed ? __( 'Show sidebar' ) : __( 'Next' ),
				next: 'create' as const,
			};
		case 'create':
			if ( createStage === 'setup' ) return null;
			return {
				title:
					createStage === 'gallery'
						? galleryStep === 'fresh'
							? __( 'Start from scratch' )
							: __( 'Start with a blueprint' )
						: __( 'Make it yours' ),
				description:
					createStage === 'details'
						? __( 'Start with this design, then tell WordPress Studio what you’d like to change.' )
						: galleryStep === 'fresh'
						? __(
								'A blank WordPress site, ready to become whatever you have in mind. Already have a site? Connect it or import a backup.'
						  )
						: __(
								'You can also start with one of these designs. Change anything you like, from the words and photos to the layout.'
						  ),
				action:
					createStage === 'gallery'
						? galleryStep === 'fresh'
							? __( 'Next' )
							: __( 'Browse designs' )
						: __( 'Start with this site' ),
				next: 'composer' as const,
			};
		case 'composer':
			return {
				title: __( 'Work with your WordPress' ),
				description: __(
					'Tell WordPress Studio what you have in mind and see it take shape. Add pages, refresh your design, or update words and images.'
				),
				action: __( 'Next' ),
				next: 'publish' as const,
			};
		case 'annotate':
			return {
				title: __( 'Annotate changes' ),
				description: __(
					'Click anywhere, select an area, or draw right on the page. Add a note about what you’d like to change.'
				),
				action: __( 'Make a change' ),
				next: 'publish' as const,
			};
		case 'annotate-tools':
			return {
				title: __( 'Point, select, or draw' ),
				description: __(
					'Use Select to click an element or drag across an area. Switch to Draw to circle or sketch what you’d like to change.'
				),
				action: __( 'Continue tour' ),
				next: 'publish' as const,
			};
		case 'annotation-context':
			return {
				title: __( 'Send your note' ),
				description: __( 'Add anything else you’d like to change, then send your message.' ),
				action: __( 'Next' ),
				next: 'publish' as const,
			};
		case 'publish':
			return {
				title: __( 'Publish your WordPress' ),
				description: __(
					'Share a preview to get feedback, or publish your site so anyone can discover it.'
				),
				action: __( 'Next' ),
				next: 'more-sites' as const,
			};
		case 'more-sites':
			return {
				title: sidebarClosed ? __( 'Open the sidebar' ) : __( 'Keep creating' ),
				description: sidebarClosed
					? __( 'Open the sidebar to find your sites and start your next idea.' )
					: __( 'You can add another site here anytime.' ),
				action: sidebarClosed ? __( 'Show sidebar' ) : __( 'Done, thanks!' ),
				next: 'completed' as const,
			};

		default:
			return null;
	}
}

function isAvailable( element: HTMLElement ): boolean {
	for ( let node: HTMLElement | null = element; node; node = node.parentElement ) {
		if (
			node.hidden ||
			node.hasAttribute( 'inert' ) ||
			node.getAttribute( 'aria-hidden' ) === 'true' ||
			getComputedStyle( node ).display === 'none' ||
			getComputedStyle( node ).visibility === 'hidden'
		)
			return false;
	}
	return true;
}

function getFocusTarget( anchor: HTMLElement | null ): HTMLElement | null | undefined {
	const dialog = anchor?.closest( '[role="dialog"]' );
	if ( anchor instanceof HTMLButtonElement && anchor.disabled ) {
		return (
			dialog?.querySelector< HTMLElement >( '[aria-invalid="true"]' ) ??
			dialog?.querySelector< HTMLElement >( 'input:not([disabled])' )
		);
	}
	if ( anchor?.matches( 'button, input, textarea, [tabindex]' ) ) return anchor;
	return (
		Array.from(
			anchor?.querySelectorAll< HTMLElement >(
				'textarea:not([disabled]), input:not([disabled]), [contenteditable="true"], button:not([disabled])'
			) ?? []
		).find(
			( element ) => element.getAttribute( 'aria-disabled' ) !== 'true' && isAvailable( element )
		) ?? dialog?.querySelector< HTMLElement >( '[data-start-blank]' )
	);
}

export function Tour( {
	inSiteDialog = false,
	createStage = 'gallery',
	blueprint,
	onContinue,
}: {
	inSiteDialog?: boolean;
	createStage?: CreateStage;
	blueprint?: string;
	onContinue?: () => void;
} ) {
	const connector = useConnector();
	const { siteId, sessionId } = useParams( { strict: false } );
	const preview = useOptionalSessionPreviewUI();
	const revealChat = useRevealSiteChat();
	const replayTour = useReplayTour();
	const { data: progress } = useTourProgress();
	const { mutate: updateProgress } = useUpdateTourProgress();
	const { data: sites } = useSites();
	const descriptionId = useId();
	const [ target, setTarget ] = useState< {
		element: HTMLElement | null;
		nextElement?: HTMLElement | null;
		title?: string;
		reason?: string;
		description?: string;
	} >( { element: null } );
	const anchor = target.element;
	const [ popoverHost, setPopoverHost ] = useState< {
		anchor: HTMLElement;
		element: HTMLElement;
	} | null >( null );
	const galleryStep = progress?.gallery ?? 'fresh';
	const sawAnnotationMode = useRef( false );
	const [ revealedAnchor, setRevealedAnchor ] = useState< HTMLElement | null >( null );
	const showNextImmediately = useRef( false );
	const focusNextAnchor = useRef( false );
	const [ dismissedCreateStages, setDismissedCreateStages ] = useState< CreateStage[] >( [] );
	const [ dismissedAnnotationTools, setDismissedAnnotationTools ] = useState( false );
	const [ sawFinalTip, setSawFinalTip ] = useState( false );
	const [ suspended, setSuspended ] = useState( false );
	const [ composerBlocked, setComposerBlocked ] = useState( false );
	const { welcome, settings, addSite } = useSearch( { strict: false } ) as {
		welcome?: true;
		settings?: string;
		addSite?: string;
	};
	usePausedTourNotice( inSiteDialog ? undefined : progress, sites );
	const step = progress?.pause ? undefined : progress?.step;
	useTourLifecycle(
		inSiteDialog,
		progress?.step,
		step === 'create' && ! addSite && sites?.length === 0
	);
	const activeSiteId = siteId ?? preview?.siteId ?? sites?.[ 0 ]?.id;
	const sidebarStep = step === 'intro' || step === 'more-sites';
	const sidebarClosed = sidebarStep && !! anchor?.hasAttribute( 'data-sidebar-toggle' );
	const matchesPlacement = inSiteDialog ? step === 'create' : step !== 'create';
	const content =
		step && matchesPlacement ? getStep( step, createStage, galleryStep, sidebarClosed ) : null;
	const hasContent = content !== null;
	const targetStep =
		step === 'create'
			? createStage === 'details'
				? 'create-blueprint'
				: galleryStep === 'design'
				? 'create-design'
				: step
			: step;
	const blocked =
		!! welcome || !! settings || ( step === 'create' ? ! addSite : !! addSite || ! sites?.length );
	useEffect( () => {
		const reset = () => {
			setDismissedCreateStages( [] );
			setDismissedAnnotationTools( false );
			setSawFinalTip( false );
			sawAnnotationMode.current = false;
			showNextImmediately.current = false;
			focusNextAnchor.current = false;
		};
		window.addEventListener( TOUR_REPLAY_EVENT, reset );
		const unsubscribe = connector.onReplayTour( () => {
			if ( inSiteDialog ) return;
			replaceOpenDialogs( () => {
				void replayTour().catch( () =>
					toast.error( __( 'Could not start the tour. Please try again.' ) )
				);
			} );
		} );
		return () => {
			window.removeEventListener( TOUR_REPLAY_EVENT, reset );
			unsubscribe();
		};
	}, [ connector, replayTour, inSiteDialog ] );

	useEffect( () => {
		if ( inSiteDialog ) return;
		if ( step === 'intro' && addSite ) {
			updateProgress( { step: 'create' } );
		}
		if ( step === 'create' && sites?.length && ! welcome && ! addSite ) {
			updateProgress( { step: 'composer' } );
		}
		if ( step === 'share' || step === 'try-chat' ) updateProgress( { step: 'publish' } );
	}, [ step, sites?.length, welcome, addSite, updateProgress, inSiteDialog ] );

	useEffect( () => {
		if ( ! inSiteDialog && step === 'composer' && ! blocked && activeSiteId )
			revealChat( activeSiteId );
	}, [ inSiteDialog, step, blocked, activeSiteId, revealChat ] );

	useEffect( () => {
		if ( ! hasContent || blocked ) {
			setTarget( ( current ) => ( current.element ? { element: null } : current ) );
			return;
		}
		const findTarget = () => {
			const target =
				Array.from(
					document.querySelectorAll< HTMLElement >(
						targetStep === 'annotate'
							? ANNOTATE_TARGET
							: targetStep === 'annotation-context'
							? ANNOTATION_CONTEXT_TARGET
							: `[data-tour~="${ targetStep === 'more-sites' ? 'intro' : targetStep }"]`
					)
				).find( isAvailable ) ??
				( step === 'intro' || step === 'more-sites'
					? Array.from( document.querySelectorAll< HTMLElement >( '[data-sidebar-toggle]' ) ).find(
							isAvailable
					  )
					: undefined );
			const annotating = !! document.querySelector( ACTIVE_ANNOTATE_TARGET );
			if ( step === 'annotate' && annotating ) {
				sawAnnotationMode.current = true;
				updateProgress( { step: 'annotate-tools' } );
				return;
			}
			if (
				step === 'annotate' &&
				! target &&
				Array.from( document.querySelectorAll< HTMLElement >( '[data-tour~="publish"]' ) ).some(
					isAvailable
				)
			) {
				updateProgress( { step: 'publish' } );
				return;
			}
			if ( step === 'annotate-tools' ) {
				if ( annotating ) sawAnnotationMode.current = true;
				const noteReady =
					document.querySelector( ANNOTATION_CONTEXT_TARGET ) &&
					! document.querySelector( '[data-annotation-editor]' );
				if ( noteReady || ! annotating ) {
					updateProgress( {
						step: noteReady
							? 'annotation-context'
							: sawAnnotationMode.current
							? 'publish'
							: 'annotate',
					} );
					return;
				}
			}
			if ( step === 'annotation-context' && ! target ) {
				updateProgress( { step: 'publish' } );
				return;
			}
			const nextSelector = targetStep === 'create' ? '[data-tour~="create-design"]' : null;
			const nextElement = nextSelector
				? Array.from( document.querySelectorAll< HTMLElement >( nextSelector ) ).find(
						isAvailable
				  ) ?? null
				: null;
			const title = target?.dataset.tourTitle;
			const reason = target?.dataset.tourReason;
			const description = target?.dataset.tourDescription;
			setTarget( ( current ) =>
				current.element === ( target ?? null ) &&
				current.nextElement === nextElement &&
				current.title === title &&
				current.reason === reason &&
				current.description === description
					? current
					: { element: target ?? null, nextElement, title, reason, description }
			);
			setComposerBlocked( !! document.querySelector( '[data-tour-blocked="true"]' ) );
			const otherSurface = Array.from(
				document.querySelectorAll< HTMLElement >(
					'[data-slot="dialog-content"][data-open], [data-slot="popover-content"][data-open], [role="menu"][data-open]'
				)
			).some(
				( element ) =>
					element.getAttribute( 'aria-describedby' ) !== descriptionId &&
					! ( sidebarStep && target && element.contains( target ) ) &&
					( ! inSiteDialog || element !== target?.closest( '[data-slot="dialog-content"]' ) )
			);
			setSuspended(
				otherSurface ||
					!! document.querySelector( '[data-annotation-editor]' ) ||
					( step !== 'annotate-tools' &&
						step !== 'annotation-context' &&
						!! document.querySelector( ACTIVE_ANNOTATE_TARGET ) )
			);
		};
		findTarget();
		const observer = new MutationObserver( findTarget );
		observer.observe( document.body, {
			childList: true,
			subtree: true,
			attributes: true,
			attributeFilter: [
				'hidden',
				'inert',
				'class',
				'style',
				'data-tour',
				'data-tour-title',
				'data-tour-reason',
				'data-tour-description',
				'data-tour-blocked',
				'data-tour-annotations',
				'data-open',
				'disabled',
				'aria-disabled',
				'aria-hidden',
				'aria-pressed',
			],
		} );
		window.addEventListener( 'resize', findTarget );
		return () => {
			observer.disconnect();
			window.removeEventListener( 'resize', findTarget );
		};
	}, [
		targetStep,
		hasContent,
		blocked,
		descriptionId,
		inSiteDialog,
		sidebarStep,
		step,
		updateProgress,
	] );

	const closedFinalTip = step === 'more-sites' && sidebarClosed && sawFinalTip;
	const eligible =
		! closedFinalTip &&
		!! anchor &&
		anchor.isConnected &&
		!! (
			anchor.dataset.tour?.split( ' ' ).includes( targetStep ?? '' ) ||
			( step === 'annotation-context' && anchor.matches( ANNOTATION_CONTEXT_TARGET ) ) ||
			( step === 'more-sites' && anchor.dataset.tour?.split( ' ' ).includes( 'intro' ) ) ||
			( ( step === 'intro' || step === 'more-sites' ) &&
				anchor.hasAttribute( 'data-sidebar-toggle' ) )
		) &&
		! blocked &&
		! suspended &&
		!! content &&
		! ( step === 'annotate-tools' && dismissedAnnotationTools ) &&
		! ( step === 'create' && dismissedCreateStages.includes( createStage ) );
	useEffect( () => {
		if ( ! eligible ) {
			setRevealedAnchor( null );
			return;
		}
		if ( showNextImmediately.current ) {
			showNextImmediately.current = false;
			setRevealedAnchor( anchor );
			return;
		}
		const timer = window.setTimeout( () => setRevealedAnchor( anchor ), 400 );
		return () => window.clearTimeout( timer );
	}, [ eligible, anchor ] );
	const open = eligible && revealedAnchor === anchor;
	useEffect( () => {
		if ( closedFinalTip ) updateProgress( { step: 'completed' } );
		else if ( step !== 'more-sites' ) setSawFinalTip( false );
		else if ( open && ! sidebarClosed ) setSawFinalTip( true );
	}, [ closedFinalTip, open, sidebarClosed, step, updateProgress ] );
	useEffect( () => {
		if ( ! anchor?.parentElement ) return;
		const element = document.createElement( 'span' );
		element.style.display = 'contents';
		anchor.after( element );
		setPopoverHost( { anchor, element } );
		return () => element.remove();
	}, [ anchor ] );
	useEffect( () => {
		if ( ! open ) return;
		const target = getFocusTarget( anchor );
		if ( ! target || target.hasAttribute( 'aria-description' ) ) return;
		const ids = target.getAttribute( 'aria-describedby' )?.split( /\s+/ ).filter( Boolean ) ?? [];
		target.setAttribute( 'aria-describedby', [ ...ids, descriptionId ].join( ' ' ) );
		return () => {
			const remaining = target
				.getAttribute( 'aria-describedby' )
				?.split( /\s+/ )
				.filter( ( id ) => id && id !== descriptionId );
			if ( remaining?.length ) target.setAttribute( 'aria-describedby', remaining.join( ' ' ) );
			else target.removeAttribute( 'aria-describedby' );
		};
	}, [ anchor, descriptionId, open ] );
	const track = useTourTracking(
		targetStep,
		open,
		step === 'composer'
			? composerBlocked
				? target.reason ?? 'blocked'
				: 'ready'
			: ( step === 'intro' || step === 'more-sites' ) && sidebarClosed
			? 'sidebar_closed'
			: 'default'
	);
	const nextStep = content?.next;

	useEffect( () => {
		if ( ! anchor || ( ! open && step !== 'create' ) ) return;
		const act = ( event: MouseEvent ) => {
			if ( open ) track( 'target_clicked' );
			const button = event.target instanceof Element ? event.target.closest( 'button' ) : null;
			if ( ! button || button.disabled || button.getAttribute( 'aria-disabled' ) === 'true' )
				return;
			if ( step === 'create' && createStage !== 'gallery' ) {
				setDismissedCreateStages( ( stages ) =>
					stages.includes( createStage ) ? stages : [ ...stages, createStage ]
				);
			} else if (
				nextStep &&
				( step === 'publish' || ( step === 'more-sites' && ! sidebarClosed ) )
			) {
				updateProgress( { step: nextStep } );
			}
		};
		anchor.addEventListener( 'click', act, true );
		return () => anchor.removeEventListener( 'click', act, true );
	}, [ open, anchor, step, nextStep, updateProgress, createStage, track, sidebarClosed ] );

	const pause = useCallback( () => {
		getFocusTarget( anchor )?.focus();
		track( 'escape', 'paused' );
		updateProgress( {
			pause: { siteId: siteId ?? preview?.siteId ?? undefined, sessionId, blueprint },
		} );
	}, [ anchor, track, updateProgress, siteId, preview?.siteId, sessionId, blueprint ] );
	useEffect( () => {
		if ( ! open || ! anchor ) return;
		const escape = ( event: globalThis.KeyboardEvent ) => {
			if (
				event.key !== 'Escape' ||
				event.isComposing ||
				! ( event.target instanceof Node ) ||
				! ( anchor.contains( event.target ) || event.target === getFocusTarget( anchor ) )
			)
				return;
			event.preventDefault();
			event.stopPropagation();
			pause();
		};
		window.addEventListener( 'keydown', escape, true );
		return () => window.removeEventListener( 'keydown', escape, true );
	}, [ open, anchor, pause ] );

	if ( ! content || ! popoverHost || popoverHost.anchor !== anchor ) return null;
	const sendButton = anchor?.querySelector< HTMLElement >( '[data-composer-send]' );
	const connectStep = step === 'composer' && target.reason === 'connect';
	const blueprintDetails = step === 'create' && createStage === 'details';
	const dismissCreateTip = ( focusTarget = getFocusTarget( anchor ) ) => {
		track( 'dismiss' );
		setDismissedCreateStages( ( stages ) => [ ...stages, createStage ] );
		focusTarget?.focus();
	};
	const firstStep = step === 'create' && createStage === 'gallery' && galleryStep === 'fresh';
	const startBlank = firstStep && sites?.length === 0;
	const focusAnchor = () => getFocusTarget( anchor )?.focus();
	const finish = ( next: typeof content.next | 'annotate' | 'skipped', action = 'next' ) => {
		track( action, next );
		if (
			( next === 'completed' || next === 'skipped' ) &&
			document.activeElement
				?.closest( '[data-slot="popover-content"]' )
				?.getAttribute( 'aria-describedby' ) === descriptionId
		) {
			focusAnchor();
		}
		updateProgress( { step: next } );
	};
	const continueTour = () => {
		showNextImmediately.current = true;
		finish(
			step === 'composer' &&
				Array.from( document.querySelectorAll< HTMLElement >( ANNOTATE_TARGET ) ).some(
					isAvailable
				)
				? 'annotate'
				: content.next
		);
	};
	const onPrimary = ( event: ReactMouseEvent< HTMLButtonElement > ) => {
		if ( connectStep || step === 'intro' ) {
			track( connectStep ? 'connect' : 'next' );
			if ( sidebarClosed ) {
				showNextImmediately.current = true;
				focusNextAnchor.current = true;
			}
			anchor?.click();
			return;
		}
		if ( step === 'create' ) {
			if ( startBlank ) {
				anchor?.click();
			} else if ( firstStep && target.nextElement ) {
				track( 'next' );
				showNextImmediately.current = true;
				updateProgress( { gallery: 'design' } );
				target.nextElement.focus();
			} else if ( blueprintDetails ) {
				track( 'next' );
				anchor?.click();
			} else {
				dismissCreateTip();
			}
			return;
		}
		if ( step === 'annotate-tools' || step === 'annotation-context' ) {
			const active = document.querySelector< HTMLElement >( ACTIVE_ANNOTATE_TARGET );
			active?.click();
			continueTour();
			return;
		}
		if ( step === 'annotate' ) {
			track( 'try_annotate' );
			getFocusTarget( anchor )?.click();
			return;
		}
		if ( step === 'more-sites' ) {
			if ( sidebarClosed ) {
				track( 'next' );
				showNextImmediately.current = true;
				focusNextAnchor.current = event.detail === 0;
				anchor?.click();
			} else {
				finish( 'completed', 'finish' );
			}
			return;
		}
		if ( event.detail === 0 && nextStep !== 'completed' ) focusNextAnchor.current = true;
		continueTour();
	};
	const onSecondary =
		connectStep || step === 'annotate'
			? ( event: ReactMouseEvent< HTMLButtonElement > ) => {
					if ( event.detail === 0 ) focusNextAnchor.current = true;
					continueTour();
			  }
			: step === 'annotate-tools'
			? () => {
					track( 'dismiss', 'annotating' );
					setDismissedAnnotationTools( true );
					focusAnchor();
			  }
			: blueprintDetails
			? () => dismissCreateTip()
			: startBlank && target.nextElement
			? () => dismissCreateTip( target.nextElement )
			: step === 'more-sites' && sidebarClosed
			? () => finish( 'completed', 'finish' )
			: step === 'create' && ! blueprintDetails && ! firstStep && onContinue
			? () => {
					track( 'next' );
					onContinue();
			  }
			: step === 'intro'
			? () => finish( 'skipped', 'skip' )
			: undefined;
	const onNavigationKeyDown = ( event: KeyboardEvent< HTMLButtonElement > ) => {
		if ( event.key !== 'Tab' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey )
			return;
		// Base UI has no trigger to return focus to when this tip uses an external anchor.
		const guards = popoverHost.element.querySelectorAll< HTMLElement >(
			'[data-base-ui-focus-guard][data-type="outside"]'
		);
		const after = guards.item( guards.length - 1 );
		if ( after ) {
			event.preventDefault();
			after.focus();
		}
	};
	return createPortal(
		<FeaturePopover.Root
			key={ sidebarClosed ? 'intro-sidebar' : targetStep }
			open={ open }
			modal={ false }
			onOpenChange={ ( nextOpen, details ) => {
				if ( ! nextOpen && details.reason === 'escape-key' ) {
					details.event.stopPropagation();
					pause();
				}
			} }
		>
			<FeaturePopover.Popup
				container={
					sidebarStep
						? anchor?.closest< HTMLElement >( '[data-slot="popover-content"]' ) ?? undefined
						: undefined
				}
				anchor={
					( step === 'composer' || step === 'annotation-context' ) &&
					! target.description &&
					anchor &&
					sendButton
						? {
								contextElement: anchor,
								getBoundingClientRect: () => {
									const composer = anchor.getBoundingClientRect();
									const button = sendButton.getBoundingClientRect();
									return new DOMRect( button.x - 16, composer.y, button.width, composer.height );
								},
						  }
						: anchor
				}
				side={
					sidebarStep && ! sidebarClosed
						? 'right'
						: step === 'composer' || step === 'annotation-context' || step === 'create'
						? 'top'
						: 'bottom'
				}
				align={
					step === 'intro' ||
					step === 'more-sites' ||
					( step === 'composer' && target.description ) ||
					firstStep
						? 'start'
						: 'end'
				}
				arrowPadding={ step === 'intro' || step === 'more-sites' ? 12 : 24 }
				sideOffset={ 20 }
				backdrop={ false }
				initialFocus={ () => {
					if ( ! focusNextAnchor.current ) return false;
					focusNextAnchor.current = false;
					return getFocusTarget( anchor ) ?? false;
				} }
				finalFocus={ false }
				title={
					step === 'composer' && target.description
						? target.title ?? __( 'Before your first prompt' )
						: content.title
				}
				description={
					step === 'composer' ? target.description ?? content.description : content.description
				}
				descriptionId={ descriptionId }
				dismissLabel={ startBlank ? __( 'Skip tour' ) : undefined }
				onDismiss={ startBlank ? () => finish( 'skipped', 'skip' ) : undefined }
				footer={
					<FeaturePopover.Navigation
						skipLabel={
							connectStep
								? __( 'Skip' )
								: startBlank
								? __( 'Browse designs' )
								: step === 'annotate' || ( step === 'create' && ! blueprintDetails && onContinue )
								? __( 'Next' )
								: step === 'annotate-tools'
								? __( 'Try it' )
								: blueprintDetails
								? __( 'Got it' )
								: step === 'more-sites'
								? __( 'Done' )
								: __( 'Skip tour' )
						}
						nextLabel={
							connectStep
								? __( 'Connect' )
								: startBlank
								? __( 'Start with a blank site' )
								: firstStep && ! target.nextElement
								? __( 'Got it' )
								: content.action
						}
						onSkip={ onSecondary }
						onNext={ onPrimary }
						onNextKeyDown={ onNavigationKeyDown }
					/>
				}
			/>
		</FeaturePopover.Root>,
		popoverHost.element
	);
}
