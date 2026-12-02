// Turns on V8's on-disk code cache before the rest loads, so later runs skip compiling it.
import { enableCompileCache } from 'node:module';

enableCompileCache?.();
void import( '../process-manager-daemon' );
