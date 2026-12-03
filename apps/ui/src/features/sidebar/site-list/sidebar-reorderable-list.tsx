import { ReorderableList, type ReorderableListProps } from '@/features/sidebar/reorderable-list';
import { useIsSelecting } from './selection';
import styles from './style.module.css';

// Rows hold still while several are selected, so a drag can't scatter them.
export function SidebarReorderableList< T >(
	props: Pick<
		ReorderableListProps< T >,
		| 'items'
		| 'getItemId'
		| 'getItemLabel'
		| 'renderItem'
		| 'onReorder'
		| 'onDragStart'
		| 'externalDrop'
		| 'children'
	>
) {
	return (
		<ReorderableList
			{ ...props }
			reorderOnDrag
			bounded={ false }
			portalPreview
			itemClassName={ styles.dragWrapper }
			previewClassName={ styles.dragPreview }
			excludeSelector="[data-reorder-exclude]"
			disabled={ useIsSelecting() || ( props.items.length < 2 && ! props.externalDrop ) }
		/>
	);
}
