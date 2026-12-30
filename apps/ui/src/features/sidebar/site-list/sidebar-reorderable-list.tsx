import { memo, type ComponentType } from 'react';
import {
	ReorderableList,
	type ReorderableItemProps,
	type ReorderableListProps,
} from '@/features/sidebar/reorderable-list';
import { useIsSelecting } from './selection';
import styles from './style.module.css';

const isSame = ( a: object = {}, b: object = {} ) => {
	const keys = Object.keys( a ) as ( keyof typeof a )[];
	return (
		keys.length === Object.keys( b ).length &&
		keys.every( ( key ) => Object.is( a[ key ], b[ key ] ) )
	);
};

// A row renders again only when its own props change: the list hands it new `itemProps` each time.
export function memoRow< P extends { itemProps?: ReorderableItemProps } >(
	Row: ComponentType< P >
) {
	return memo(
		Row,
		( { itemProps: before, ...previous }, { itemProps: after, ...next } ) =>
			isSame( before, after ) && isSame( previous, next )
	);
}

// Rows hold still while several are selected, so a drag can't scatter them.
export function SidebarReorderableList< T >(
	props: Pick<
		ReorderableListProps< T >,
		| 'className'
		| 'items'
		| 'getItemId'
		| 'getItemLabel'
		| 'renderItem'
		| 'onReorder'
		| 'onDragStart'
		| 'reorderOnDrag'
		| 'externalDrop'
		| 'additionalKeyboardHandles'
		| 'children'
	>
) {
	return (
		<ReorderableList
			{ ...props }
			bounded={ false }
			portalPreview
			itemClassName={ styles.dragWrapper }
			previewClassName={ styles.dragPreview }
			excludeSelector="[data-reorder-exclude]"
			disabled={ useIsSelecting() || ( props.items.length < 2 && ! props.externalDrop ) }
		/>
	);
}
