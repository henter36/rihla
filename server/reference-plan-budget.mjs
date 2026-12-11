// Owner direction #485: quality first for plan_trip; the old discovery
// profile is unchanged. Numeric values are provisional engineering settings,
// not a monetary authorization or a claim about provider/model capacity.
// Stay below the existing 300-second in-flight reservation window.
export const REFERENCE_PILOT_TIMEOUT_MS=240000;
const DEFAULT_DAYS=7;
const MAX_TOOLS=112;
const MAX_OUTPUT=120000;

export function referencePlanBudget(tripDays){
 // The caller will use owner-scoped known dates; an unknown duration does
 // not force a question before the model can interpret the natural request.
 const days=Number.isSafeInteger(tripDays)&&tripDays>0?Math.min(tripDays,45):DEFAULT_DAYS;
 return {reasoning:{effort:'high'},max_tool_calls:Math.min(MAX_TOOLS,Math.max(16,8*days)),
  max_output_tokens:Math.min(MAX_OUTPUT,32000+8000*days)};
}
