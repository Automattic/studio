import { createContext } from 'react';
import type { SitePrompt } from '@/features/composer';

export const StartSiteContext = createContext< ( ( draft: SitePrompt ) => void ) | null >( null );
