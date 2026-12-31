import { createPendingSlot } from '@/lib/pending-slot';

// The SSH form's values a `connect-ssh-site` link filled in.
export const pendingSshSiteSlot = createPendingSlot< Record< string, string > >();
