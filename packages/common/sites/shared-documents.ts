import { z } from 'zod';

const documentId = z.number().int().positive();

export const sharedDocumentRequestSchema = z.discriminatedUnion( 'action', [
	z.object( { action: z.literal( 'list' ) } ),
	z.object( { action: z.literal( 'read' ), document: documentId } ),
	z.object( {
		action: z.literal( 'add' ),
		title: z.string().trim().min( 1 ),
		content: z.string(),
	} ),
	z.object( {
		action: z.literal( 'save' ),
		document: documentId,
		changed: z.string().min( 1 ),
		content: z.string(),
	} ),
	z.object( { action: z.literal( 'delete' ), document: documentId } ),
] );
export type SharedDocumentRequest = z.infer< typeof sharedDocumentRequestSchema >;

const documentSummary = z.object( { id: documentId, title: z.string() } );
const documentDetails = z.object( {
	title: z.string(),
	content: z.string(),
	changed: z.string(),
	modified: z.string(),
	// The bot's name, or null when a person changed it.
	changedBy: z.string().nullable(),
} );
export type SharedDocumentSummary = z.infer< typeof documentSummary >;
export type SharedDocument = z.infer< typeof documentDetails >;

export const sharedDocumentResultSchema = z.union( [
	z.object( { documents: z.array( documentSummary ) } ),
	documentDetails,
	documentSummary,
	z.object( { success: z.literal( true ) } ),
] );
export type SharedDocumentResult = z.infer< typeof sharedDocumentResultSchema >;
