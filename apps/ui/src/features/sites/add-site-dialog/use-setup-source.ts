import { useCallback, useState } from 'react';
import type { SetupSource } from './context';
import type { SelectedSiteFolder } from '@/data/core';

export function useSetupSource() {
	const [ source, setSource ] = useState< SetupSource >( { type: 'blank' } );
	const adoptFolder = useCallback( ( folder: SelectedSiteFolder ) => {
		setSource( ( current ) =>
			current.type === 'blank' ||
			( current.type === 'folder' && current.folder.path !== folder.path )
				? { type: 'folder', folder }
				: current
		);
	}, [] );
	return { source, setSource, adoptFolder };
}
