// Each group of adjacent images has a starting attachment offset. The final
// index is the card inside that group, including for single-image messages.
export function galleryId( entryId: string, offset: number ) {
	return `${ entryId }:images:${ offset }`;
}

export function replyImageId( entryId: string ) {
	return 'reply-image:' + entryId;
}

// A gallery selection identifies the full source among any annotation captures.
export function gallerySourceId( entryId: string ) {
	return 'gallery-image:' + entryId;
}
