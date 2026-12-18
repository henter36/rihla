import {createContext,useContext} from 'react';

// The local draft belongs only to this connection attempt. The shell takes a copy
// on mount so returning to connection tools cannot carry it into another session.
export const WebDraftContext=createContext(null);
export const useWebDraft=()=>useContext(WebDraftContext);
