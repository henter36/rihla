"""Offline draft examples. python check-day-edit.py /path/to/main/contracts/openapi.yaml"""
import json
import sys
from pathlib import Path
import yaml
from jsonschema import Draft202012Validator, FormatChecker

base = yaml.safe_load(Path(sys.argv[1]).read_text(encoding="utf8"))
patch = json.loads(Path(__file__).with_name("day-edit.json").read_text(encoding="utf8"))
schemas = base["components"]["schemas"]
assert not schemas.keys() & patch["components"]["schemas"].keys()
assert not base["paths"].keys() & patch["paths"].keys()
schemas.update(patch["components"]["schemas"])
assert "devToken" in base["components"]["securitySchemes"]
count = 0


def check(name, data, expected=True):
    global count
    root = {"components": base["components"], "$ref": "#/components/schemas/DayEdit"+name+"Proposed"}
    validator = Draft202012Validator(root, format_checker=FormatChecker())
    errors = list(validator.iter_errors(data))
    assert (not errors) == expected, (name, errors)
    count += 1


def identity(n):
    return f"00000000-0000-4000-8000-{n:012}"


common = dict(requestId=identity(1), tripId=identity(2), dayId="madrid-2", baseRevision=7)
key = dict(common, previewId=identity(3))
for change in [
    dict(kind="delay", visitId="breakfast", minutes=30),
    dict(kind="add_wish", wishId="wish1"),
    dict(kind="replace", visitId="walk", reason="rain"),
    dict(kind="move", visitId="lunch", start=780),
    dict(kind="change_lodging", lodgingGroupId="stay1", optionId="hotel2"),
    dict(kind="remove", visitId="walk"),
]:
    check("Request", dict(common, change=change))
for bad in [dict(kind="remove"), dict(kind="delay", minutes=0, visitId="walk"),
            dict(kind="move", visitId="walk", start=1440), dict(change, auto=True)]:
    check("Request", dict(common, change=bad), False)
fact = dict(basis="unknown", verification="unchecked", sourceIds=[], checkedAt=None)
place = dict(name="Madrid", address=None, identity=fact, location=fact)
day = dict(id="madrid-2", city="Madrid", date="2026-12-22", zone="Europe/Madrid",
           start=540, end=1140, startPlace=place, endPlace=place, visits=[], legs=[],
           preliminaryOptions=[], freeTimeNote="Free day after removing the only optional stop")
impact = dict(travelMinutesDelta=-15, costDeltaMinor=None, currency=None,
              unknownCosts=["fare"], basis="estimate")
preview = dict(key, status="ready", days=[day], sources=[], impact=impact,
               expiresAt="2026-12-22T08:20:00Z", summary="Remove walk", bookingExecuted=False)
check("Preview", preview)
for status in ["blocked", "needs_input", "unknown_outcome"]:
    check("Preview", dict(common, status=status, reason="Review required", bookingExecuted=False))
for bad in [dict(days=[]), dict(days=[dict(day, date="2026-02-30")]),
            dict(bookingExecuted=True), dict(status="blocked"), dict(impact=dict(impact,basis="confirmed"))]:
    check("Preview", dict(preview, **bad), False)
accept = dict(key, accept=True)
check("Accept", accept)
for bad in [dict(accept=False),dict(days=[day]),dict(baseRevision=0),dict(auto=True)]:
    check("Accept", dict(accept, **bad), False)
receipt = dict(key, status="saved", revision=8, bookingExecuted=False)
check("Receipt", receipt)
check("Receipt", dict(receipt, bookingExecuted=True), False)

# Example acceptance oracle only. No host, database or model is called.
def decision(request, current, owner=True, expired=False, protected=False, replay=False):
    if not owner:
        return 403
    if request != accept:
        return 409
    if replay:
        return receipt
    if expired:
        return 410
    if current != preview["baseRevision"] or protected:
        return 409
    return receipt


assert decision(accept, 7) == receipt
assert decision(accept, 8) == 409
assert decision(accept, 8, replay=True) == receipt
assert decision(accept, 8, replay=True, owner=False) == 403
assert decision(accept, 7, protected=True) == 409
assert decision(accept, 7, expired=True) == 410
assert decision(dict(accept, dayId="other"), 7) == 409
print(count, "schema cases and 7 illustrative decisions passed")

