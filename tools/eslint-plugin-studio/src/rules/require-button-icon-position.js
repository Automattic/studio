function visibleChildren( element ) {
	return element.children.filter( ( child ) => {
		if ( child.type === 'JSXText' ) return child.value.trim();
		return (
			child.type !== 'JSXExpressionContainer' || child.expression.type !== 'JSXEmptyExpression'
		);
	} );
}

function leadingIcons( node ) {
	if ( node.type === 'JSXExpressionContainer' ) return leadingIcons( node.expression );
	if ( node.type === 'LogicalExpression' && node.operator === '&&' ) {
		return leadingIcons( node.right );
	}
	if ( node.type === 'ConditionalExpression' ) {
		return [ ...leadingIcons( node.consequent ), ...leadingIcons( node.alternate ) ];
	}
	if ( node.type !== 'JSXElement' ) return [];
	const { name } = node.openingElement.name;
	if ( name === 'svg' || name === 'Spinner' || name?.endsWith( 'Icon' ) ) {
		return [ node.openingElement ];
	}

	// The padding selector matches the direct child, even when the SVG is nested.
	if ( name === 'span' ) {
		const children = visibleChildren( node );
		if ( children.length === 1 && leadingIcons( children[ 0 ] ).length ) {
			return [ node.openingElement ];
		}
	}
	return [];
}

/** @type {import('eslint').Rule.RuleModule} */
export default {
	meta: {
		type: 'problem',
		fixable: 'code',
		schema: [],
		messages: {
			missingPosition:
				'Add data-icon="inline-start" to the leading icon or its wrapper so the button applies icon padding.',
		},
	},
	create( context ) {
		const buttons = new Set();
		return {
			ImportDeclaration( node ) {
				if ( node.source.value !== '@studio/ds' ) return;
				for ( const specifier of node.specifiers ) {
					if ( [ 'Button', 'ToolbarButton' ].includes( specifier.imported?.name ) ) {
						buttons.add( specifier.local.name );
					}
				}
			},
			JSXElement( node ) {
				if ( ! buttons.size ) return;
				let button = node.openingElement;
				if ( ! buttons.has( button.name.name ) ) {
					// A trigger can supply the children of its render prop's button.
					const render = button.attributes.find( ( attr ) => attr.name?.name === 'render' );
					button = render?.value?.expression?.openingElement;
					if ( ! button || ! buttons.has( button.name.name ) ) return;
				}
				if (
					button.attributes.some(
						( attr ) =>
							( attr.name?.name === 'variant' && attr.value?.value === 'unstyled' ) ||
							( attr.name?.name === 'size' && attr.value?.value === 'inline' )
					)
				) {
					return;
				}
				const children = visibleChildren( node );
				if ( children.length < 2 ) return;
				for ( const icon of leadingIcons( children[ 0 ] ) ) {
					if ( icon.attributes.some( ( attr ) => attr.name?.name === 'data-icon' ) ) continue;
					context.report( {
						node: icon,
						messageId: 'missingPosition',
						fix: ( fixer ) => fixer.insertTextAfter( icon.name, ' data-icon="inline-start"' ),
					} );
				}
			},
		};
	},
};
