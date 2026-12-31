import { createContext, useMemo, useState } from 'react';
import type { ReplyImage } from '@/data/image-reply';

type GalleryTarget = { node: HTMLElement; scope?: string; image?: ReplyImage };
export type GalleryDock = {
	canSendImages: boolean;
	host: HTMLDivElement;
	setTarget: ( target: GalleryTarget | null ) => void;
};

export const GalleryComposerContext = createContext< GalleryDock | null >( null );

export function useGalleryComposer( canSendImages: boolean ) {
	const [ target, setTarget ] = useState< GalleryTarget | null >( null );
	const [ host ] = useState( () => document.createElement( 'div' ) );
	const dock = useMemo( () => ( { host, setTarget, canSendImages } ), [ host, canSendImages ] );
	return { dock, target };
}
