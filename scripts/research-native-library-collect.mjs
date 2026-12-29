// Explicit in-process owner job, not a CLI, web endpoint, provider operation
// or trip approval. Reuses the read-only archived receipt and the trusted
// public index handle/policy; the caller controls when a source read runs.
import {readOwnedNativeArchiveForLibrary} from './research-general-operator-readback.mjs';
import {collectTravelerAnswerPublicPlaces} from '../server/native-public-source-collection.mjs';
import {fetchPublicPage} from '../server/research-source-inspection.mjs';
export async function collectArchivedNativePublicPlaces(directory,owner,requestId,sha256,{
 testOnly=false,libraryIndex,policy,fetchPage,clock,maxPages
}={}){
 if(testOnly&&(typeof fetchPage!=='function'||fetchPage===fetchPublicPage||fetchPage===globalThis.fetch))throw new Error('NATIVE_LIBRARY_TEST_READER_REQUIRED');
 const {snapshot,raw}=readOwnedNativeArchiveForLibrary(directory,owner,requestId,sha256,{testOnly});
 return collectTravelerAnswerPublicPlaces({snapshot,raw,libraryIndex,policy,fetchPage,clock,maxPages});
}
