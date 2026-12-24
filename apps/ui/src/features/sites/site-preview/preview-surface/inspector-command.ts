import { DESIGN_SYSTEM_PREVIEW_PATH } from '@studio/agent/protocol/chat-artifacts';
import { INSPECTOR_COMMAND_EVENT } from '@studio/agent/protocol/inspector/page-script';
import { __ } from '@wordpress/i18n';
import type { SiteAnnotations } from '@/features/annotations';
import type { AnnotationTool } from '@studio/agent/protocol/inspector/shortcuts';

function dispatchCommand( detail: unknown ): string {
	return `window.dispatchEvent(new CustomEvent(${ JSON.stringify(
		INSPECTOR_COMMAND_EVENT
	) }, { detail: ${ JSON.stringify( detail ) } }));`;
}

export function buildPickAtScript( x: number, y: number ) {
	return dispatchCommand( { pickAt: { x, y } } );
}

// The command that mirrors the notes into a site page, in the theme's accent
// as `element` resolves it.
export function getPageInspectorCommand(
	annotations: SiteAnnotations,
	element: Element,
	tool: AnnotationTool
) {
	// Only notes picked on a page. Told about a note on the design system or
	// in an email, the page would report it off screen and hide its editor.
	const notes = annotations.notes.filter(
		( note ) => note.url && note.url !== DESIGN_SYSTEM_PREVIEW_PATH
	);
	return getInspectorCommand( { ...annotations, notes }, element, tool );
}

export function buildInspectorCommandScript(
	annotations: SiteAnnotations,
	element: Element,
	tool: AnnotationTool
): string {
	return dispatchCommand( getPageInspectorCommand( annotations, element, tool ) );
}
export function getInspectorCommand(
	annotations: SiteAnnotations,
	element: Element,
	tool: AnnotationTool
) {
	const theme = getComputedStyle( element );
	const { notes } = annotations;
	return {
		active: annotations.active,
		tool,
		areaSelection: true,
		busy: !! ( annotations.preparing || annotations.sending ),
		editingId: notes.some( ( note ) => note.id === annotations.editingId )
			? annotations.editingId
			: null,
		notes: notes.map(
			( {
				id,
				number,
				selector,
				url,
				documentRect,
				point,
				staged,
				kind,
				drawing,
				regions,
				regionMarker,
			} ) => ( {
				id,
				kind,
				drawing,
				number,
				selector,
				url,
				documentRect,
				regionMarker,
				regions: regions?.map( ( { documentRect } ) => ( { documentRect } ) ),
				point,
				pending: ! staged,
			} )
		),
		annotationLabel: __( 'Annotation' ),
		pendingAnnotationLabel: __( 'Pending annotation' ),
		fontFamily: '"Studio Annotation", system-ui',
		accent: theme.getPropertyValue( '--accent' ).trim(),
		penColor: theme.getPropertyValue( '--accent' ).trim(),
		onAccent: theme.getPropertyValue( '--accent-foreground' ).trim(),
		motionDuration: theme.getPropertyValue( '--motion-duration-surface' ).trim(),
		motionEasing: theme.getPropertyValue( '--motion-ease-enter' ).trim(),
	};
}

export function buildClearSelectionScript( selectionId: string ): string {
	return dispatchCommand( { clearSelection: selectionId } );
}
