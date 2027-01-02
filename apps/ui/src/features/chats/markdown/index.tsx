import { DESIGN_SYSTEM_PREVIEW_PATH } from '@studio/agent/protocol/chat-artifacts';
import { CodeBlock } from '@studio/ds';
import { DesignSystemIcon } from '@studio/ds/icons';
import { clsx } from 'clsx';
import { __ } from '@wordpress/i18n';
import { isValidElement, memo, useMemo } from 'react';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { CopyButton } from '@/features/chats/copy-button';
import { ToolLink } from '@/features/chats/tool-link';
import { CODE_TEXT_ATTRIBUTE } from '@/features/chats/use-text-context-menu';
import { closeOpenMarkdown, splitMarkdownBlocks } from './blocks';
import { ChatLink } from './chat-link';
import styles from './style.module.css';
import type { ReactNode } from 'react';
import type { Components } from 'react-markdown';

function extractText( node: ReactNode ): string {
	if ( typeof node === 'string' ) {
		return node;
	}
	if ( typeof node === 'number' ) {
		return String( node );
	}
	if ( Array.isArray( node ) ) {
		return node.map( extractText ).join( '' );
	}
	if ( isValidElement< { children?: ReactNode } >( node ) ) {
		return extractText( node.props.children );
	}
	return '';
}

function MarkdownCodeBlock( { children }: { children?: ReactNode } ) {
	// Strip the single trailing newline react-markdown appends to fenced code.
	const text = useMemo( () => extractText( children ).replace( /\n$/, '' ), [ children ] );
	const className = isValidElement< { className?: string } >( children )
		? children.props.className
		: undefined;
	const language = /language-([\w-]+)/.exec( className ?? '' )?.[ 1 ];
	return (
		<CodeBlock
			className={ styles.codeBlock }
			code={ text }
			language={ language }
			{ ...{ [ CODE_TEXT_ATTRIBUTE ]: text } }
		>
			{ text ? (
				<CopyButton className={ styles.codeCopy } text={ text } label={ __( 'Copy' ) } />
			) : null }
		</CodeBlock>
	);
}

// Data Machine serves charts from its shared files repository, so use the
// alt text its make_chart tool supplies to distinguish charts from other PNGs there.
function isDataMachineChart( src?: string, alt?: string ) {
	return (
		!! src &&
		/\/datamachine-files\/[^?#]+\.png(?:[?#]|$)/i.test( src ) &&
		/\b(?:bar|line) chart of .+ by category$/.test( alt ?? '' )
	);
}

const baseComponents: Components = {
	h1: ( { children } ) => <h1 className={ styles.h1 }>{ children }</h1>,
	h2: ( { children } ) => <h2 className={ styles.h2 }>{ children }</h2>,
	h3: ( { children } ) => <h3 className={ styles.h3 }>{ children }</h3>,
	h4: ( { children } ) => <h4 className={ styles.h4 }>{ children }</h4>,
	img: ( { src, alt, title } ) => (
		<span className={ clsx( styles.imageFrame, isDataMachineChart( src, alt ) && styles.chart ) }>
			<img src={ src } alt={ alt } title={ title } />
		</span>
	),
	ul: ( { children } ) => <ul className={ styles.ul }>{ children }</ul>,
	ol: ( { children } ) => <ol className={ styles.ol }>{ children }</ol>,
	li: ( { children } ) => <li className={ styles.li }>{ children }</li>,
	blockquote: ( { children } ) => (
		<blockquote className={ styles.blockquote }>{ children }</blockquote>
	),
	hr: () => <hr className={ styles.hr } />,
	table: ( { children } ) => (
		<div className={ styles.tableWrap }>
			<table className={ styles.table }>{ children }</table>
		</div>
	),
	th: ( { children } ) => <th className={ styles.th }>{ children }</th>,
	td: ( { children } ) => <td className={ styles.td }>{ children }</td>,
	code: ( { className, children, ref: _ref, ...props } ) => {
		const isInline = ! className && ! String( children ).includes( '\n' );
		if ( isInline ) {
			return (
				<code className={ styles.codeInline } { ...props }>
					{ children }
				</code>
			);
		}
		return (
			<code className={ className } { ...props }>
				{ children }
			</code>
		);
	},
	pre: ( { children } ) => <MarkdownCodeBlock>{ children }</MarkdownCodeBlock>,
};

const components: Components = {
	...baseComponents,
	a: ( { children, href } ) => {
		if ( href === DESIGN_SYSTEM_PREVIEW_PATH ) {
			return (
				<ToolLink
					icon={ <DesignSystemIcon aria-hidden="true" /> }
					aria-label={ __( 'Open Design System' ) }
					path={ DESIGN_SYSTEM_PREVIEW_PATH }
				>
					{ __( 'Design System' ) }
				</ToolLink>
			);
		}
		return <ChatLink href={ href }>{ children }</ChatLink>;
	},
};

/** Only phrasing content belongs in a question's legend. */
export function InlineMarkdown( { children }: { children: string } ) {
	return (
		<ReactMarkdown
			allowedElements={ [ 'a', 'strong', 'em', 'code' ] }
			unwrapDisallowed
			components={ components }
		>
			{ children }
		</ReactMarkdown>
	);
}

const remarkPlugins = [ remarkGfm ];

function transformChatUrl( url: string ) {
	return url === DESIGN_SYSTEM_PREVIEW_PATH ? url : defaultUrlTransform( url );
}

const MarkdownBlock = memo( function MarkdownBlock( {
	text,
	components,
}: {
	text: string;
	components: Components;
} ) {
	return (
		<ReactMarkdown
			remarkPlugins={ remarkPlugins }
			components={ components }
			urlTransform={ transformChatUrl }
		>
			{ text }
		</ReactMarkdown>
	);
} );

// Renders block by block, so a streaming reply re-parses only its last block.
export const Markdown = memo( function Markdown( {
	children,
	streaming = false,
}: {
	children: string;
	streaming?: boolean;
} ) {
	const blocks = splitMarkdownBlocks( children );
	return (
		<div className={ styles.root }>
			{ blocks.map( ( block, index ) => (
				<MarkdownBlock
					key={ index }
					text={ streaming && index === blocks.length - 1 ? closeOpenMarkdown( block ) : block }
					components={ components }
				/>
			) ) }
		</div>
	);
} );
