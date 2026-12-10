export const STUDIO_CHAT_ARTIFACT_VERSION = 1 as const;

// Not a URL path: Studio renders the design system page itself.
export const DESIGN_SYSTEM_PREVIEW_PATH = 'studio:design-system';

export interface StudioChatArtifactWidgetDraft {
	type: string;
	widgetProps: Record< string, unknown >;
}

export interface StudioChatArtifactData {
	version: typeof STUDIO_CHAT_ARTIFACT_VERSION;
	id: string;
	widgets: StudioChatArtifactWidgetDraft[];
}

export function isStudioChatArtifactData( value: unknown ): value is StudioChatArtifactData {
	const candidate = value as Partial< StudioChatArtifactData >;
	return (
		isRecord( value ) &&
		candidate.version === STUDIO_CHAT_ARTIFACT_VERSION &&
		typeof candidate.id === 'string' &&
		Array.isArray( candidate.widgets ) &&
		candidate.widgets.every( isStudioChatArtifactWidgetDraft )
	);
}

export function isStudioChatArtifactWidgetDraft(
	value: unknown
): value is StudioChatArtifactWidgetDraft {
	const candidate = value as Partial< StudioChatArtifactWidgetDraft >;
	return (
		isRecord( value ) && typeof candidate.type === 'string' && isRecord( candidate.widgetProps )
	);
}

export function isRecord( value: unknown ): value is Record< string, unknown > {
	return Boolean( value ) && typeof value === 'object' && ! Array.isArray( value );
}

// Legacy transcript markers. take_screenshot used to append its media widget
// payload to the tool result text behind these prefixes; artifacts are now
// emitted structurally, so the markers survive only in old persisted sessions.
const MEDIA_WIDGET_PAYLOAD_MARKERS = [ 'mediaWidgetPayload=', 'mediaWidgetPayloads=' ] as const;

export function stripMediaWidgetPayloadLines( text: string ): string {
	// Fast path: new sessions never contain the markers, and this runs over
	// every tool result on each conversation render.
	if ( ! text.includes( 'mediaWidgetPayload' ) ) {
		return text;
	}
	return text
		.split( '\n' )
		.filter(
			( line ) => ! MEDIA_WIDGET_PAYLOAD_MARKERS.some( ( marker ) => line.startsWith( marker ) )
		)
		.join( '\n' )
		.trim();
}

export function getMediaAltText( widget: StudioChatArtifactWidgetDraft, fallback: string ): string {
	const { alt } = widget.widgetProps;
	return typeof alt === 'string' && alt.trim() ? alt : fallback;
}

export function getLocalMediaPath( widget: StudioChatArtifactWidgetDraft ): string | null {
	const { source } = widget.widgetProps;
	if ( ! isRecord( source ) || source.type !== 'local' || typeof source.path !== 'string' ) {
		return null;
	}
	return source.path;
}

export function getSafeMediaUrl( widget: StudioChatArtifactWidgetDraft ): string | null {
	const { url } = widget.widgetProps;
	if ( typeof url !== 'string' ) {
		return null;
	}
	try {
		const parsed = new URL( url );
		return [ 'http:', 'https:', 'data:' ].includes( parsed.protocol ) ? url : null;
	} catch {
		return null;
	}
}

export function isDesignSystemPreviewWidget( widget: StudioChatArtifactWidgetDraft ): boolean {
	return widget.type === 'site-preview' && widget.widgetProps.path === DESIGN_SYSTEM_PREVIEW_PATH;
}

// Offers wp-admin once the agent has curated it: `path` opens it in the preview,
// and `user` names the Staff account when it opens as that account.
export function isAdminLinkWidget( widget: StudioChatArtifactWidgetDraft ): boolean {
	return widget.type === 'admin-link' && typeof widget.widgetProps.path === 'string';
}

// A card that starts a chat on another site with a first message the agent wrote.
export const NEW_CHAT_OFFER_WIDGET = 'new-chat-offer';

export interface NewChatOffer {
	siteId: string;
	siteName: string;
	prompt: string;
}

export function getNewChatOffer( widget: StudioChatArtifactWidgetDraft ): NewChatOffer | null {
	const { siteId, siteName, prompt } = widget.widgetProps;
	return widget.type === NEW_CHAT_OFFER_WIDGET &&
		typeof siteId === 'string' &&
		typeof siteName === 'string' &&
		typeof prompt === 'string'
		? { siteId, siteName, prompt }
		: null;
}

export function isRenderableMediaWidget( widget: StudioChatArtifactWidgetDraft ): boolean {
	return (
		widget.type === 'media' &&
		widget.widgetProps.mediaKind === 'image' &&
		( Boolean( getLocalMediaPath( widget ) ) || Boolean( getSafeMediaUrl( widget ) ) )
	);
}
