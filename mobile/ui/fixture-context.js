// Whether the app runs against the synthetic test host (App.js knows from /health). Device
// readings are replaced by synthetic points there, so no real coordinates leave the phone.
import {createContext,useContext} from 'react';
export const FixtureContext=createContext(false);
export const useFixture=()=>useContext(FixtureContext)===true;
// What produced the results on this server (health.providerResponses): a live model in the
// owner's limited pilot, or synthetic test data. Shown beside a result; never «verified».
export const ResultSourceContext=createContext(null);
export const useResultSource=()=>useContext(ResultSourceContext);
