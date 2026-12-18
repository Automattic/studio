import { createContext, type ReactNode } from 'react';
import type { SitePrompt } from '@/features/chats';

export const StartPageContext = createContext< ReactNode >( null );
export const StartSiteContext = createContext< ( ( draft: SitePrompt ) => void ) | null >( null );
