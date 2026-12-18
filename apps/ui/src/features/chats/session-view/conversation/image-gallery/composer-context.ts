import { createContext, useState } from 'react';
import type { ReplyImage } from '@/data/image-reply';

type GalleryTarget = { node: HTMLElement; scope?: string; image?: ReplyImage };
export type GalleryDock = {
	host: HTMLDivElement;
	setTarget: ( target: GalleryTarget | null ) => void;
};

export const GalleryComposerContext = createContext< GalleryDock | null >( null );

export function useGalleryComposer() {
	const [ target, setTarget ] = useState< GalleryTarget | null >( null );
	const [ dock ] = useState( () => ( { host: document.createElement( 'div' ), setTarget } ) );
	return { dock, target };
}
