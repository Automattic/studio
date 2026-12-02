import { ScrollArea } from '@base-ui/react/scroll-area';
import styles from './style.module.css';

export const ScrollAreaRoot = ScrollArea.Root;
export const ScrollAreaViewport = ScrollArea.Viewport;
export const ScrollAreaContent = ScrollArea.Content;

export function ScrollAreaScrollbar() {
	return (
		<ScrollArea.Scrollbar className={ styles.scrollbar }>
			<ScrollArea.Thumb className={ styles.thumb } />
		</ScrollArea.Scrollbar>
	);
}
