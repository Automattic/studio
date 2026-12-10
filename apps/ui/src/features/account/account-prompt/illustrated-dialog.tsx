import {
	Dialog,
	DialogContent,
	DialogHeader,
	DialogTitle,
	StudioIcon,
	VisuallyHidden,
} from '@studio/ds';
import { clsx } from 'clsx';
import { useId } from 'react';
import { AnnotationIllustration } from './annotation-illustration';
import site1 from './assets/site-1.png';
import site2 from './assets/site-2.png';
import site3 from './assets/site-3.png';
import styles from './style.module.css';
import type { ComponentProps, ReactNode, Ref } from 'react';

export function IllustratedPrompt( {
	title,
	description,
	descriptionId,
	illustration = 'sites',
	showStudioIcon = true,
	flush,
	className,
	notice,
	children,
	ref,
}: {
	title: string;
	description: string;
	descriptionId?: string;
	illustration?: 'sites' | 'annotations';
	showStudioIcon?: boolean;
	flush?: boolean;
	className?: string;
	notice?: ReactNode;
	children: ReactNode;
	ref?: Ref< HTMLDivElement >;
} ) {
	return (
		<div ref={ ref } className={ clsx( styles.body, flush && styles.flush, className ) }>
			{ illustration === 'annotations' ? (
				<AnnotationIllustration />
			) : (
				<div aria-hidden="true" className={ styles.illustration }>
					<span className={ styles.cardStart } style={ { backgroundImage: `url(${ site1 })` } } />
					<span className={ styles.cardEnd } style={ { backgroundImage: `url(${ site3 })` } } />
					<span className={ styles.cardCenter } style={ { backgroundImage: `url(${ site2 })` } } />
					{ showStudioIcon ? <StudioIcon className={ styles.studioIcon } /> : null }
				</div>
			) }
			<h2 className={ styles.title }>{ title }</h2>
			<p id={ descriptionId } className={ styles.description }>
				{ description }
			</p>
			{ notice }
			<div className={ styles.actions }>{ children }</div>
		</div>
	);
}

export function IllustratedDialog( {
	open,
	onOpenChange,
	title,
	finalFocus,
	initialFocus,
	ref,
	footer,
	children,
}: Pick< ComponentProps< typeof DialogContent >, 'finalFocus' | 'initialFocus' | 'ref' > & {
	open: boolean;
	onOpenChange: ( open: boolean ) => void;
	title: string;
	footer?: ReactNode;
	children: ( descriptionId: string ) => ReactNode;
} ) {
	const descriptionId = useId();
	return (
		<Dialog open={ open } onOpenChange={ onOpenChange }>
			<DialogContent
				ref={ ref }
				className={ styles.dialog }
				aria-describedby={ descriptionId }
				finalFocus={ finalFocus }
				initialFocus={ initialFocus }
			>
				<DialogHeader>
					<VisuallyHidden>
						<DialogTitle>{ title }</DialogTitle>
					</VisuallyHidden>
				</DialogHeader>
				{ children( descriptionId ) }
				{ footer && <div className={ styles.footer }>{ footer }</div> }
			</DialogContent>
		</Dialog>
	);
}
