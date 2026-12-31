import { z } from 'zod';

const pageId = z.number().int().positive();
const place = z.number().int().nonnegative();
const title = z.string().trim().min( 1 );

export const knowledgeRequestSchema = z.discriminatedUnion( 'action', [
	z.object( { action: z.literal( 'list' ) } ),
	z.object( { action: z.literal( 'read' ), page: pageId } ),
	z.object( { action: z.literal( 'add' ), title, content: z.string(), inside: place.optional() } ),
	z.object( {
		action: z.literal( 'save' ),
		page: pageId,
		changed: z.string().min( 1 ),
		title,
		content: z.string(),
	} ),
	z.object( { action: z.literal( 'move' ), page: pageId, inside: place } ),
	z.object( {
		action: z.literal( 'delete' ),
		page: pageId,
		descendants: z.enum( [ 'keep', 'delete' ] ).optional(),
	} ),
] );
export type KnowledgeRequest = z.infer< typeof knowledgeRequestSchema >;

export const knowledgePageSummarySchema = z.object( {
	id: pageId,
	title: z.string(),
	parent: place,
} );
const pageDetails = knowledgePageSummarySchema.extend( {
	content: z.string(),
	changed: z.string(),
	modified: z.string(),
	// The bot's name, or null when a person changed it.
	changedBy: z.string().nullable(),
} );
export type KnowledgePageSummary = z.infer< typeof knowledgePageSummarySchema >;
export type KnowledgePage = z.infer< typeof pageDetails >;

export const knowledgeResultSchema = z.union( [
	z.object( { pages: z.array( knowledgePageSummarySchema ) } ),
	pageDetails,
	z.object( { id: pageId, title: z.string() } ),
	z.object( { success: z.literal( true ) } ),
] );
export type KnowledgeResult = z.infer< typeof knowledgeResultSchema >;
