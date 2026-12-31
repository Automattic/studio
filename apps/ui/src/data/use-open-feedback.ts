import { useNavigate } from '@tanstack/react-router';
import { useCallback } from 'react';
import { useConnector } from '@/data/core';

// Opens the Send feedback dialog over the current screen, where the host can send feedback.
export function useOpenFeedback(): ( () => void ) | undefined {
	const connector = useConnector();
	const navigate = useNavigate();
	const open = useCallback(
		() =>
			void navigate( {
				to: '.',
				state: true,
				search: ( previous: Record< string, unknown > ) => ( { ...previous, feedback: true } ),
			} ),
		[ navigate ]
	);
	return connector.sendFeedback ? open : undefined;
}
