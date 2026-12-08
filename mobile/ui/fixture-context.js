// Whether the app runs against the synthetic test host (App.js knows from /health). Device
// readings are replaced by synthetic points there, so no real coordinates leave the phone.
import {createContext,useContext} from 'react';
export const FixtureContext=createContext(false);
export const useFixture=()=>useContext(FixtureContext)===true;
