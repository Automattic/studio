import { CommandSheet } from '@studio/ds';
import type { ComponentProps } from 'react';
import styles from './style.module.css';

type ComposerTrayProps = Omit<
	ComponentProps< typeof CommandSheet >,
	'anchor' | 'container' | 'popupClassName' | 'sideOffset'
> & { anchor: HTMLElement | null };

export function ComposerTray( { anchor, ...props }: ComposerTrayProps ) {
	return (
		<CommandSheet
			{ ...props }
			anchor={ anchor }
			container={ anchor }
			sideOffset={ 0 }
			popupClassName={ styles.commandTray }
		/>
	);
}
